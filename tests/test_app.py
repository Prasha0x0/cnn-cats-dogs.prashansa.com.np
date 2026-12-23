import ast
import io
import json
from pathlib import Path

import pytest
import torch
from PIL import Image
from torchvision import models

import app


def test_training_label_order():
    script = Path(app.__file__).with_name("cnn_cats_dogs.py")
    tree = ast.parse(script.read_text(encoding="utf-8"))
    expr = next(node.value for node in tree.body if isinstance(node, ast.Assign)
                and any(isinstance(t, ast.Name) and t.id == "CLASSES" for t in node.targets))
    expected = ast.parse("sorted(p.name for p in root.iterdir() if p.is_dir())", mode="eval").body
    assert ast.dump(expr) == ast.dump(expected)
    assert app.CLASSES == ("Cat", "Dog")


def test_photo_orientation_rgb_and_limits(monkeypatch):
    file = io.BytesIO()
    image = Image.new("L", (80, 40), 120)
    exif = image.getexif()
    exif[274] = 6
    image.save(file, format="JPEG", exif=exif)
    raw = file.getvalue()
    photo = app.read_photo(raw)
    assert (photo.mode, photo.size) == ("RGB", (40, 80))
    with pytest.raises(ValueError, match="readable"):
        app.read_photo(b"invalid")
    monkeypatch.setattr(app, "MAX_PIXELS", 20)
    with pytest.raises(ValueError, match="pixels"):
        app.read_photo(raw)
    monkeypatch.setattr(app, "MAX_BYTES", 2)
    with pytest.raises(ValueError, match="MiB"):
        app.read_photo(raw)


def test_size_comes_from_run(tmp_path):
    with pytest.raises(ValueError, match="metrics.json"):
        app.crop_size(tmp_path)
    metrics = tmp_path / "metrics.json"
    for value in [96, 128, False, -1]:
        metrics.write_text(json.dumps({"img_size": value}), encoding="utf-8")
        if type(value) is int and value > 0:
            assert app.crop_size(tmp_path) == value
        else:
            with pytest.raises(ValueError):
                app.crop_size(tmp_path)


def test_checkpoint_prediction_and_layer4_map(tmp_path):
    torch.manual_seed(42)
    path = tmp_path / "resnet18.pt"
    torch.save(models.resnet18(weights=None, num_classes=2).state_dict(), path)
    model = app.load_model(path)
    assert not model.training
    crop, tensor = app.prepare(Image.new("RGB", (200, 100), (255, 0, 0)), 96)
    assert tensor.shape == (1, 3, 96, 96)
    assert tensor[0, 0, 0, 0].item() == pytest.approx((1 - app.MEAN[0]) / app.STD[0])
    values, empty = app.predict(model, tensor)
    assert empty is None
    probs, cam = app.predict(model, tensor, with_map=True)
    assert probs == pytest.approx(values)
    assert sum(probs) == pytest.approx(1)
    assert cam.shape == (96, 96)
    assert 0 <= cam.min() <= cam.max() <= 1
    assert not model.layer4._forward_hooks
    assert app.overlay(crop, cam).size == crop.size
    torch.save({}, path)
    with pytest.raises(ValueError, match="weights"):
        app.load_model(path)
