"""Read a local ResNet18 training run and classify one photo on the CPU."""

import io
import json
import pickle
from pathlib import Path
from threading import Lock

import torch
from PIL import Image, ImageOps, UnidentifiedImageError
from torch.nn import functional as F
from torchvision import models
from torchvision.transforms import v2

# cnn_cats_dogs.py sorts the Cat and Dog folder names before it assigns labels.
CLASSES = tuple(sorted(("Cat", "Dog")))
MEAN = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)
MAX_BYTES = 10 * 1024 * 1024
MAX_PIXELS = 32_000_000


def crop_size(directory):
    """Read the evaluation size saved beside this checkpoint."""
    try:
        size = json.loads((directory / "metrics.json").read_text(encoding="utf-8"))["img_size"]
    except (OSError, KeyError, TypeError, ValueError) as exc:
        raise ValueError("Choose a training directory with a readable metrics.json.") from exc
    if type(size) is not int or not 1 <= size <= 1024:
        raise ValueError("Use a run with a crop size from 1 to 1024 pixels.")
    return size


def read_photo(data):
    if len(data) > MAX_BYTES:
        raise ValueError("Choose a file of 10 MiB or less.")
    try:
        with Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "WEBP")) as image:
            if image.width * image.height > MAX_PIXELS:
                raise ValueError("Choose a photo with at most 32 million pixels.")
            return ImageOps.exif_transpose(image).convert("RGB")
    except (UnidentifiedImageError, OSError, SyntaxError, Image.DecompressionBombError) as exc:
        raise ValueError("Choose a readable JPEG, PNG or WebP photo within the size limit.") from exc


def prepare(image, size):
    """Apply the training script's PIL resize and tensor centre crop."""
    side = int(size * 1.15)
    image = image.copy()
    image.thumbnail((side * 2, side * 2))
    square = image.resize((side, side))
    crop = v2.CenterCrop(size)(v2.ToImage()(square))
    shown = v2.ToPILImage()(crop)
    tensor = v2.Normalize(MEAN, STD)(v2.ToDtype(torch.float32, scale=True)(crop))
    return shown, tensor.unsqueeze(0)


def load_model(path):
    model = models.resnet18(weights=None, num_classes=len(CLASSES))
    try:
        state = torch.load(path, map_location="cpu", weights_only=True)
        model.load_state_dict(state, strict=True)
    except (OSError, RuntimeError, ValueError, TypeError, EOFError, KeyError, pickle.UnpicklingError) as exc:
        raise ValueError("Cannot read these weights. Use resnet18.pt from your two-class training run.") from exc
    return model.eval()


def predict(model, tensor, with_map=False):
    """Return softmax scores and an optional layer4 Grad-CAM for the top logit."""
    if not with_map:
        with torch.inference_mode():
            return model(tensor).softmax(dim=1)[0].tolist(), None

    activations = []

    def save_features(module, inputs, output):
        activations.append(output)

    hook = model.layer4.register_forward_hook(save_features)
    try:
        with torch.enable_grad():
            logits = model(tensor)
            target = int(logits[0].argmax())
            features = activations[0]
            gradient, = torch.autograd.grad(logits[0, target], features)
            with torch.no_grad():
                weights = gradient.mean(dim=(2, 3), keepdim=True)
                cam = (weights * features).sum(dim=1, keepdim=True).relu()
                cam = F.interpolate(cam, size=tensor.shape[-2:], mode="bilinear", align_corners=False)
                cam = cam[0, 0] / (cam.max() + 1e-8)
                return logits.softmax(dim=1)[0].tolist(), cam.cpu()
    finally:
        hook.remove()


def overlay(crop, cam):
    """Blend amber into the crop in proportion to the positive map value."""
    mask = Image.fromarray((cam.clamp(0, 1) * (255 * 0.60)).round().byte().numpy())
    return Image.composite(Image.new("RGB", crop.size, "#ffb12e"), crop, mask)


def main():
    import streamlit as st

    st.set_page_config(page_title="Cat or dog?", layout="centered")

    @st.cache_resource(show_spinner="Reading local weights")
    def cached_model(path, modified_ns, file_size):
        # All sessions share this model. Keep each forward hook private to one call.
        return load_model(path), Lock()

    st.title("Cat or dog?")
    st.write("Use your trained ResNet18 to read one photo. The app runs on this computer.")
    directory = Path(st.text_input("Training directory", "outputs")).expanduser()
    checkpoint = directory / "resnet18.pt"
    try:
        stat = checkpoint.stat()
        size = crop_size(directory)
    except FileNotFoundError:
        st.info("Choose the output directory from your training run. It must contain resnet18.pt and metrics.json.")
        return
    except (OSError, ValueError) as exc:
        st.error(str(exc))
        return

    st.caption(f"The model sees a {size} × {size} centre crop. Use a run trained on the Cat and Dog folders.")
    with st.form("photo"):
        upload = st.file_uploader("Pet photo", type=["jpg", "jpeg", "png", "webp"],
                                  help="Up to 10 MiB and 32 million pixels.")
        with_map = st.checkbox("Show the Grad-CAM overlay")
        submitted = st.form_submit_button("Read photo", type="primary")
    if not submitted:
        return
    if upload is None:
        st.info("Choose a photo first.")
        return
    try:
        crop, tensor = prepare(read_photo(upload.getvalue()), size)
        model, lock = cached_model(str(checkpoint.resolve()), stat.st_mtime_ns, stat.st_size)
        with lock:
            probabilities, cam = predict(model, tensor, with_map)
    except (ValueError, OSError, RuntimeError) as exc:
        st.error(str(exc))
        return

    label = CLASSES[max(range(len(CLASSES)), key=probabilities.__getitem__)]
    st.subheader(f"Model answer: {label}")
    st.image(crop, caption="The crop used for this answer", width=min(360, size * 3))
    for name, value in zip(CLASSES, probabilities):
        st.progress(value, text=f"{name}: {value:.1%}")
    st.caption("Softmax turns the two scores into shares that sum to 100%. A high share can accompany a wrong answer.")
    if cam is not None:
        st.image(overlay(crop, cam), caption=f"Grad-CAM for the {label} score", width=min(360, size * 3))
        st.caption("Amber marks regions that support this score in layer4. The map has its own scale.")


if __name__ == "__main__":
    main()
