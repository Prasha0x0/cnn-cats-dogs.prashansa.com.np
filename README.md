<h1 align="center">Cats and dogs</h1>
<p align="center">Train two image classifiers on the same pet photos and see where each one makes mistakes.</p>
<p align="center">
  <a href="https://colab.research.google.com/github/Prasha0x0/cnn-cats-dogs.prashansa.com.np/blob/main/cnn_cats_dogs.ipynb"><img src="https://colab.research.google.com/assets/colab-badge.svg" alt="Open in Colab"></a>
  <a href="https://cnn-cats-dogs.prashansa.com.np"><img src="https://img.shields.io/badge/demo-open%20in%20browser-2ea44f" alt="Open the showcase"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-0BSD-lightgrey" alt="BSD Zero Clause licence"></a>
  <img src="https://img.shields.io/badge/language-Python-3776ab" alt="Python">
  <img src="https://img.shields.io/badge/framework-PyTorch-ee4c2c" alt="PyTorch">
</p>
<p align="center">
  <a href="outputs/grad_cam.png"><img src="outputs/grad_cam.png" width="760" alt="Six test photos above their ResNet18 heatmaps. The first photo shows a dog. ResNet18 predicts cat."></a><br>
  <small>First six test crops, in split order. In the first crop, the warmest patch is beside the dog. Photos from <a href="https://www.kaggle.com/datasets/shaunthesheep/microsoft-catsvsdogs-dataset">Microsoft Cats and Dogs</a>.</small>
</p>

**ResNet18 got 566 of the 600 test photos right. The scratch CNN got 451 right.** That is 115 more correct answers in total. The saved counts do not show which photos changed from right to wrong or from wrong to right. Both models saw 96 × 96 pixel crops. One split, one seed.

| Model | Trainable parameters | Epochs | Correct / test | Test accuracy |
| --- | ---: | ---: | ---: | ---: |
| SimpleCNN from scratch | 1,174,690 | 10 | 451 / 600 | 75.17% |
| ResNet18 from ImageNet | 11,177,538 | 3 | 566 / 600 | 94.33% |

## Try it in your browser

[Open the showcase](https://cnn-cats-dogs.prashansa.com.np). Follow a prediction in the **story**, step through the **talk**, read the method in the **paper**, or try the image experiments in the **lab**. The site uses saved figures. Photo experiments run in your browser. To train the models, follow [Run locally with uv](#run-locally-with-uv).

## The two models

**SimpleCNN** learns its filters from scratch. Each of its four blocks applies two convolutions and pools nearby values. The head averages each feature map, applies dropout and gives one score per class.

**ResNet18** starts with filters learned on ImageNet. Each residual block sends its input through two convolutions and along a shortcut. If the shape changes, the shortcut changes the input to match. The block adds the two results, then applies ReLU, which sets negative values to zero. A new head gives scores for cat and dog. Training updates the whole network. The new output layer starts with a learning rate of 0.001. The pretrained layers start at 0.0001. The schedule reduces both rates during training.

## Results

The run used 2,000 photos per class and skipped zero files. The split had 2,800 training photos, 600 validation photos and 600 test photos. Read each row below as one true class.

| Actual label | SimpleCNN predicts cat | SimpleCNN predicts dog | ResNet18 predicts cat | ResNet18 predicts dog |
| --- | ---: | ---: | ---: | ---: |
| Cat (307) | 248 | 59 | 287 | 20 |
| Dog (293) | 90 | 203 | 14 | 279 |

SimpleCNN called 90 dogs cats. ResNet18 made that error 14 times. The counts come from the [test matrices](outputs/confusion_matrices.png). The [metrics file](outputs/metrics.json) records accuracy to four decimal places.

![Loss at left and accuracy at right, by training epoch. Dashed lines show training and solid lines show validation. At epoch two, SimpleCNN validation loss rises and accuracy falls. Later points generally improve. The blue SimpleCNN curves cover ten epochs. The ochre ResNet18 curves cover three.](outputs/training_curves.png)

## Grad-CAM

Grad-CAM draws a map for one class score. Here it uses the raw score for the class ResNet18 picked, before softmax converts the two scores to probabilities. A gradient measures how sensitive that raw score is to a small change in a feature value. Grad-CAM averages the gradients in each output channel of `layer4`. It uses these averages to weight the feature maps, adds the maps and keeps the positive values. Each map starts with just 3 × 3 locations and has its own colour scale.

In the first crop, the warmest patch lies to the right of the dog. It marks a region associated with the Cat score. To test the effect of that background, change the background in the crop and run the model again. The displayed Cat probability rounds to 56%.

![Eight ResNet18 errors in order of model confidence. Two cats receive a rounded dog score of 100%.](outputs/mistakes.png)

The script ranked all 34 ResNet18 errors by the probability it gave its chosen class. It sorted the scores before rounding. The strip shows the highest eight. It shows each resized photo before the centre crop. Photos from [Microsoft Cats and Dogs, via Kaggle](https://www.kaggle.com/datasets/shaunthesheep/microsoft-catsvsdogs-dataset).

The published run chose ResNet18 for the galleries because it had the higher rounded test accuracy. The current training script chooses the gallery model by its highest validation accuracy.

## Quick start in Google Colab

1. Open the [saved metrics](outputs/metrics.json) and the [five figures](outputs/) to inspect the published run. You can do this without a GPU or a dataset download.
2. [Open the project notebook in Colab](https://colab.research.google.com/github/Prasha0x0/cnn-cats-dogs.prashansa.com.np/blob/main/cnn_cats_dogs.ipynb) to inspect its setup.
3. To repeat the published settings with the training script, follow [Run locally with uv](#run-locally-with-uv).

## Run locally with uv

Download and extract [Microsoft Cats and Dogs](https://www.kaggle.com/datasets/shaunthesheep/microsoft-catsvsdogs-dataset). Pass the directory that contains both `Cat/` and `Dog/`. From the repo root, run this command with [uv](https://docs.astral.sh/uv/). Replace the data path if needed.

```sh
uv run --with-requirements requirements.txt python cnn_cats_dogs.py --data data/PetImages --out runs/published-settings --max-per-class 2000 --img-size 96 --epochs-cnn 10 --epochs-resnet 3
```

The first run downloads the ImageNet weights. Use a fresh output directory for each run. At the end, open `metrics.json` and `grad_cam.png` there. To use all photos, set `--max-per-class 0`. Use a GPU and allow memory for all decoded images.

## How it works

1. Shuffle file paths with seed 42, cap each class, decode the photos and skip unreadable files. Shuffle the pooled photos and split by file.
2. Train on random crops, flips, small rotations and colour changes. Use a centre crop for validation and test. Normalize all crops with the ImageNet channel means and standard deviations.
3. Train each model with cross-entropy, AdamW and a cosine learning-rate schedule. Keep the first checkpoint that reaches each model's highest validation accuracy.
4. Evaluate both checkpoints on the same test set. Save the counts as plots and the accuracies as JSON.

![Sixteen training crops after augmentation. The pets appear at different positions, angles and scales.](outputs/augmented_samples.png)

These are the first 16 views in the previewed training batch. The folders supply the labels. The third tile in the top row looks dog-like and carries the label Cat. Check the original before treating it as a label error. Photos from [Microsoft Cats and Dogs, via Kaggle](https://www.kaggle.com/datasets/shaunthesheep/microsoft-catsvsdogs-dataset).

## Limits

- One split, one seed. The split has no duplicate check or grouping by animal. Related photos could occur on both sides.
- The models differ in architecture, size, starting weights, learning rates and number of training passes. The accuracy gap compares these complete training recipes. To test the effect of ImageNet weights, train two ResNet18 models with the same settings and change only their starting weights.
- The run has no saved split manifest or dependency lock. A new download or library version can change results.
- Grad-CAM gives a coarse map for one class score. A rounded score of 100% can accompany a wrong prediction.

## Repository layout

| Path | Contents |
| --- | --- |
| `cnn_cats_dogs.ipynb` | Project notebook |
| `cnn_cats_dogs.py` | Training script with Python cells and a command-line entry point |
| `outputs/` | Five published figures and the metrics file |
| `requirements.txt` | Python dependencies for local training |
| `site/` | Source for the showcase, talk, paper and lab |
| `.github/workflows/python.yml` | Python workflow |

## Licence and data

The code uses the [BSD Zero Clause licence](LICENSE). The photos in the figures come from [Microsoft Cats and Dogs on Kaggle](https://www.kaggle.com/datasets/shaunthesheep/microsoft-catsvsdogs-dataset). The dataset has its own terms. Download the source photos separately. Torchvision supplies the pretrained [ResNet18 ImageNet weights](https://pytorch.org/vision/stable/models/generated/torchvision.models.resnet18.html).
