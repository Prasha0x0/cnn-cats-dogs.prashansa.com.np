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

**ResNet18 identified 115 more pets on the same 600 test photos.** Both models saw 96 × 96 pixel crops. One split, one seed.

| Model | Trainable parameters | Epochs | Correct / test | Test accuracy |
| --- | ---: | ---: | ---: | ---: |
| SimpleCNN from scratch | 1,174,690 | 10 | 451 / 600 | 75.17% |
| ResNet18 from ImageNet | 11,177,538 | 3 | 566 / 600 | 94.33% |

## Try it in your browser

[Open the showcase](https://cnn-cats-dogs.prashansa.com.np). Follow a prediction in the **story**, step through the **talk**, read the method in the **paper**, or try the image experiments in the **lab**. The site uses saved figures. Photo experiments run in your browser. To train the models, open the notebook.

## The two models

**SimpleCNN** learns its filters from scratch. Each of its four blocks applies two convolutions and pools nearby values. The head averages each feature map, applies dropout and gives one score per class.

**ResNet18** starts with filters learned on ImageNet. Each residual block adds its input, or a projection of it, to the block output. A new head gives scores for cat and dog. Training updates the whole network. The head learns at ten times the rate of the pretrained layers.

## Results

The run used 2,000 photos per class and skipped zero files. The split had 2,800 training photos, 600 validation photos and 600 test photos. Read each row below as one true class.

| Actual label | SimpleCNN predicts cat | SimpleCNN predicts dog | ResNet18 predicts cat | ResNet18 predicts dog |
| --- | ---: | ---: | ---: | ---: |
| Cat (307) | 248 | 59 | 287 | 20 |
| Dog (293) | 90 | 203 | 14 | 279 |

SimpleCNN called 90 dogs cats. ResNet18 made that error 14 times. The counts come from the [test matrices](outputs/confusion_matrices.png). The [metrics file](outputs/metrics.json) records accuracy to four decimal places.

![Loss and accuracy by epoch. SimpleCNN validation accuracy dips early and then improves. ResNet18 reaches higher validation accuracy in three epochs.](outputs/training_curves.png)

## Grad-CAM

Grad-CAM uses gradients to weight the last block's feature maps for the predicted class. The hero figure enlarges a 3 × 3 ResNet18 map over each crop. A warm region supports that score. Each map has its own scale. In the first column, the model gives cat a rounded score of 56%.

![Eight ResNet18 errors in order of model confidence. Two cats receive a rounded dog score of 100%.](outputs/mistakes.png)

The strip shows eight of the 34 errors. It shows the resized photos before the center crop. The published gallery used test accuracy to choose ResNet18. New runs use peak validation accuracy to select the gallery model.

## Quick start in Google Colab

1. [Open the notebook](https://colab.research.google.com/github/Prasha0x0/cnn-cats-dogs.prashansa.com.np/blob/main/cnn_cats_dogs.ipynb).
2. Choose **Runtime > Change runtime type** and select a GPU.
3. Select **Runtime > Run all**. The data cell downloads the public Kaggle dataset without credentials. The parameters cell starts with the published settings.
4. Read the two test reports and inspect the figures below them. The runtime saves the metrics, figures and best weights in `outputs/`.

## Run locally with uv

Download and extract [Microsoft Cats and Dogs](https://www.kaggle.com/datasets/shaunthesheep/microsoft-catsvsdogs-dataset). Pass the directory that contains both `Cat/` and `Dog/`. From the repo root, run this command with [uv](https://docs.astral.sh/uv/). Replace the data path if needed.

```sh
uv run --with-requirements requirements.txt python cnn_cats_dogs.py --data data/PetImages --out runs/published-settings --max-per-class 2000 --img-size 96 --epochs-cnn 10 --epochs-resnet 3
```

The first run downloads the ImageNet weights. Use a fresh output directory for each run. At the end, open `metrics.json` and `grad_cam.png` there. To use all photos, set `--max-per-class 0`. Use a GPU and allow memory for all decoded images.

## Read a photo with your local model

Train ResNet18 with `cnn_cats_dogs.py` using the `Cat/` and `Dog/` folders. Keep `resnet18.pt` and `metrics.json` together in the training output directory. From the repository root, run:

```sh
uv run --with-requirements requirements-app.txt streamlit run app.py
```

Open the local address and enter your training output directory, for example `runs/published-settings`. Choose a JPEG, PNG or WebP photo, then select **Read photo**. The app shows the centre crop and both model probabilities. Select **Show the Grad-CAM overlay** before reading the photo to see which regions support the predicted class. A high probability can accompany a wrong answer. The public showcase uses saved results.

## How it works

1. Shuffle file paths with seed 42, cap each class, decode the photos and skip unreadable files. Shuffle the pooled photos and split by file.
2. Train on random crops, flips, small rotations and colour changes. Use a center crop for validation and test. Normalize all crops with the ImageNet channel means and standard deviations.
3. Train each model with cross-entropy, AdamW and a cosine learning-rate schedule. Keep the first checkpoint that reaches each model's highest validation accuracy.
4. Evaluate both checkpoints on the same test set. Save the counts as plots and the accuracies as JSON.

![Sixteen training crops after augmentation. The pets appear at different positions, angles and scales.](outputs/augmented_samples.png)

## Limits

- One split, one seed. The split has no duplicate check or grouping by animal. Related photos could occur on both sides.
- The models differ in size, initialization, learning rates and training time in epochs. This comparison measures the combined recipes.
- The run has no saved split manifest or dependency lock. A new download or library version can change results.
- Grad-CAM gives a coarse map for one class score. A rounded score of 100% can accompany a wrong prediction.

## Repository layout

| Path | Contents |
| --- | --- |
| `cnn_cats_dogs.ipynb` | Colab setup, training cells and inline figures |
| `cnn_cats_dogs.py` | The same pipeline in Python cells and a command-line entry point |
| `app.py` | Local Streamlit app that reads one photo with your trained ResNet18 |
| `outputs/` | Five published figures and the metrics file |
| `requirements.txt` | Python dependencies for local training |
| `site/` | Source for the showcase, talk, paper and lab |
| `.github/workflows/python.yml` | Script and notebook checks |

## Licence and data

The code uses the [BSD Zero Clause licence](LICENSE). The photos in the figures come from [Microsoft Cats and Dogs on Kaggle](https://www.kaggle.com/datasets/shaunthesheep/microsoft-catsvsdogs-dataset). The dataset has its own terms. Download the source photos separately. Torchvision supplies the pretrained [ResNet18 ImageNet weights](https://pytorch.org/vision/stable/models/generated/torchvision.models.resnet18.html).
