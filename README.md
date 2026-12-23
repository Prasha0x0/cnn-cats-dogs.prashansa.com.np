<h1 align="center">Cats and dogs</h1>
<p align="center">Follow one photo through an image classification experiment and compare a CNN trained from scratch with a ResNet18 model trained first on ImageNet.</p>
<p align="center">
  <a href="https://colab.research.google.com/github/Prasha0x0/cnn-cats-dogs.prashansa.com.np/blob/main/cnn_cats_dogs.ipynb"><img src="https://colab.research.google.com/assets/colab-badge.svg" alt="Open the notebook in Google Colab"></a>
  <a href="https://cnn-cats-dogs.prashansa.com.np/"><img src="https://img.shields.io/badge/live%20site-Cats%20and%20dogs-28645f" alt="Visit the live Cats and dogs site"></a>
</p>
<p align="center">
  <a href="https://cnn-cats-dogs.prashansa.com.np/"><img src="site/src/assets/scene/posters/pets-wide.webp" width="900" alt="A drawing made of points shows a seated cat facing a larger dog."></a>
</p>

**ResNet18 got 566 of 600 test photos right. SimpleCNN got 451 right.** Both models took the same test using 96 × 96 colour crops. ResNet18 got 115 more answers right in total. That is an accuracy gap of 19.17 percentage points, rounded from the counts. The published comparison covers one split and one seed.

## Results

The script selected 2,000 files from each class before opening them. All 4,000 were readable in the published run. Both models used the same 2,800 photos for training, 600 for validation and 600 for testing.

| Model | Trainable parameters | Training epochs | Correct / tested | Errors | Test accuracy |
| --- | ---: | ---: | ---: | ---: | ---: |
| SimpleCNN, trained from scratch | 1,174,690 | 10 | 451 / 600 | 149 | 75.2% |
| ResNet18, fine-tuned from ImageNet | 11,177,538 | 3 | 566 / 600 | 34 | 94.3% |

The confusion matrices show which labels the models mixed up. Read across one folder label at a time. For example, of the 293 photos labelled Dog, SimpleCNN called 90 Cat and ResNet18 called 14 Cat.

| Folder label | SimpleCNN predicted Cat | SimpleCNN predicted Dog | ResNet18 predicted Cat | ResNet18 predicted Dog |
| --- | ---: | ---: | ---: | ---: |
| Cat (307 photos) | 248 | 59 | 287 | 20 |
| Dog (293 photos) | 90 | 203 | 14 | 279 |

The metrics file records test accuracy to four decimal places. The matrices give the counts behind those values. [Metrics JSON](outputs/metrics.json) · [Original confusion matrices](outputs/confusion_matrices.png)

## Quick start in Google Colab

1. [Open the project notebook in Google Colab](https://colab.research.google.com/github/Prasha0x0/cnn-cats-dogs.prashansa.com.np/blob/main/cnn_cats_dogs.ipynb).
2. Under **Runtime**, choose **Change runtime type**, select a **GPU** and save.
3. Under **Runtime**, choose **Run all**. The data cell downloads the photos without a Kaggle account. After training, inspect the test accuracies and the saved figures.

The data download was checked separately. The full training script completed with the published settings on a CPU. That completion check took place outside Colab.

## Run locally with uv

Install [uv](https://docs.astral.sh/uv/). Download and extract [Microsoft Cats and Dogs](https://www.kaggle.com/datasets/shaunthesheep/microsoft-catsvsdogs-dataset). The `--data` directory must contain `Cat/` and `Dog/`. From the repository root, run the published training settings with a fresh output directory.

```sh
uv run --with-requirements requirements.txt python cnn_cats_dogs.py --data data/PetImages --out runs/repeat-01 --max-per-class 2000 --img-size 96 --epochs-cnn 10 --epochs-resnet 3 --batch-size 64
```

The script uses CUDA when available and a CPU otherwise. It holds the selected images in memory. The first run needs internet access to fetch the ImageNet weights unless they are already in the local cache.

Open `runs/repeat-01/metrics.json` for the split sizes and test accuracies. The same directory holds the figures and each model’s best weights. Choose another directory for a later run so you can compare the outputs.

## Read a photo with your local model

Train ResNet18 with `cnn_cats_dogs.py` using the `Cat/` and `Dog/` folders. Keep `resnet18.pt` and `metrics.json` together in the training output directory. From the repository root, run:

```sh
uv run --with-requirements requirements-app.txt streamlit run app.py
```

Open the local address and enter your training output directory, for example `runs/published-settings`. Choose a JPEG, PNG or WebP photo, then select **Read photo**. The app shows the centre crop and both model probabilities. Select **Show the Grad-CAM overlay** before reading the photo to see which regions support the predicted class. A high probability can accompany a wrong answer. The public site shows saved results and runs no trained model.

## How it works

1. **Prepare the photos.** The script uses seed 42. It shuffles paths within each class, selects the requested number, and decodes the readable files. It resizes each photo to a 110 × 110 square for this experiment. This can change the animal’s proportions. It then shuffles the readable files together and splits them into training, validation and test sets.
2. **Make the input crops.** During training, the script takes random crops, resizes them, and applies random flips, small rotations and colour changes. For validation and testing it takes the middle 96 × 96 pixels. It normalises the three colour channels using the ImageNet means and standard deviations.
3. **Train both models.** SimpleCNN learns its filters from scratch. Each of its four blocks filters twice and pools nearby values. ResNet18 starts with ImageNet weights and a new two-class output layer. Training updates the whole network. Both models use cross-entropy loss, the AdamW optimiser and a cosine learning-rate schedule.
4. **Select the weights.** After each epoch, the script measures validation accuracy. For each model it keeps the first set of weights to reach its highest validation accuracy. It reloads those weights for the test.
5. **Inspect individual answers.** The published error strip shows the eight highest predicted probabilities among ResNet18’s 34 errors. It shows each full resized square. The Grad-CAM figure shows the first six evaluated centre crops in test order. At revision `83d2ec4`, rounded test accuracy selected ResNet18 for both galleries. The current script selects the gallery model by peak validation accuracy.

In the first Grad-CAM crop, the folder label is Dog. ResNet18 predicted Cat with a probability that rounds to 56%. Grad-CAM uses the raw Cat score before conversion to a probability. The warmest part of the overlay lies to the right of the dog. Testing whether that background changed the answer would require a controlled edit to the crop and another prediction. [Saved Grad-CAM figure](outputs/grad_cam.png) · [Eight test errors](outputs/mistakes.png)

## What the site offers

| Page | What you can do |
| --- | --- |
| [Home](https://cnn-cats-dogs.prashansa.com.np/) | Watch a 26 second film of 9,216 points, drawn live in the browser. Then follow the dog from the point drawing to a test crop. Inspect example feature maps, compare the test counts and see the Grad-CAM result. |
| [Lab](https://cnn-cats-dogs.prashansa.com.np/lab/) | Move a filter across a photo, follow the layer shapes, change a training view, explore test counts, reveal saved overlays and read the learning curves. |
| [Talk](https://cnn-cats-dogs.prashansa.com.np/talk/) | Step through the experiment in 16 slides, open the notes or download the talk PDF. |
| [Paper](https://cnn-cats-dogs.prashansa.com.np/paper/) | Check the method, stage tables, accuracy calculations and repeat instructions. A PDF reader edition is available. |
| [About](https://cnn-cats-dogs.prashansa.com.np/about/) | Find the original figures, project sources, author and licence notices. |

The home scene uses fixed example filters because the published archive contains no trained weights. Its feature maps illustrate the layer shapes. For the raised Grad-CAM display, the scene builder estimated a 3 × 3 map from the colours in the saved figure. In the displayed photo, 117 pixels under a printed caption were filled from the rows above. The original figure remains available for comparison.

## Limits

- The split is by file. The script does not check for duplicates or group related photos. Related images could appear in different sets.
- The two models differ in architecture, size, starting weights, learning rates and training epochs. To measure the effect of pretraining alone, compare two ResNet18 models under matched settings.
- The matrices give totals for each model. They do not identify which individual photos changed from a correct answer to an error or the other way round.
- Each Grad-CAM overlay enlarges nine spatial values and uses its own colour scale. A warm area shows an association with a class score. A predicted probability can round to 100% even when the folder label differs.
- The published archive contains the figures and metrics. It lacks the trained weights, file-to-split list, dependency lock and per-photo predictions. The site uses saved results and browser demonstrations. It does not run either trained classifier.

## Independent repeat

On **23 December 2026**, a second full run used the published settings on a CPU. It read 3,999 of the 4,000 selected files. The split contained 2,799 training photos, 599 validation photos and 601 test photos.

| Run | Test photos | SimpleCNN test accuracy | ResNet18 test accuracy |
| --- | ---: | ---: | ---: |
| Published run | 600 | 0.7517 | 0.9433 |
| CPU repeat | 601 | 0.7354 | 0.9484 |

ResNet18 had higher test accuracy in both runs. Both used seed 42. These results do not measure how accuracy varies across seeds or establish why the values changed.

## Repository layout

| Path | Contents |
| --- | --- |
| `cnn_cats_dogs.ipynb` | Project notebook with the data download |
| `cnn_cats_dogs.py` | Training, evaluation and figure generation |
| `app.py`, `requirements-app.txt` | Local app that reads one photo with your trained ResNet18 |
| `tests/` | Tests for the local app |
| `requirements.txt` | Python dependencies for a local run |
| `outputs/` | Published metrics and five original figures |
| `site/` | Source and assets for the five-page showcase |
| `site/src/data/run.ts` | Figure labels, model stages and counts transcribed from the confusion matrices |
| `LICENSE` | Code licence |

## Licence and data

The code uses the [BSD Zero Clause licence](LICENSE). The photos in the training views, error strip and Grad-CAM figure come from Microsoft Cats and Dogs, distributed via Kaggle. The photos have separate terms. Consult the dataset source before reusing them. [Microsoft Cats and Dogs dataset](https://www.kaggle.com/datasets/shaunthesheep/microsoft-catsvsdogs-dataset)

Torchvision supplies the pretrained ResNet18 weights used for transfer learning. [ResNet18 model and weights](https://pytorch.org/vision/stable/models/generated/torchvision.models.resnet18.html)
