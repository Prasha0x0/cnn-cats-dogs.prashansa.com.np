import { camCases, mistakeCases, models, run } from "./run.ts";

export interface TalkSlide {
  id: string;
  title: string;
  paper: string;
  section: string;
  story: string;
  storyLabel: string;
  notes: readonly string[];
}

const sections = {
  data: "Task and data",
  methods: "Models and training",
  results: "Evaluation and results",
  "paper-grad-cam": "Read a Grad-CAM map",
  limitations: "Discussion and limitations",
  reproduce: "Repeat the experiment",
};

const storySections = {
  "one-photo": "Follow one photo",
  answers: "Compare the test results",
  split: "Give each photo a job",
  filters: "See what a filter reads",
  models: "Compare the two models",
  learning: "Choose the saved weights",
  errors: "Count the mistakes by class",
  look: "Look again at the first dog",
  limits: "Inspect the limits",
  continue: "Inspect the result yourself",
};

function slide(
  id: string, title: string, section: keyof typeof sections,
  story: keyof typeof storySections, ...notes: string[]
): TalkSlide {
  return {
    id, title, paper: `/paper/#${section}`, section: sections[section],
    story: `/#${story}`, storyLabel: storySections[story], notes,
  };
}

const [scratch, resnet] = models;
const galleryRule = "For the published figures, the script chose ResNet18 because it had the higher rounded test accuracy.";

export const slides = [
  slide("cat-or-dog", "Two models learned to tell cats from dogs", "data", "one-photo",
    "Keep this dog in mind. Both models took a square crop. The published archive gives no SimpleCNN scores for this dog. Ask the audience what they see before showing the saved ResNet18 answer.",
    `A convolutional neural network learns filters that respond to patterns in an image. The figure shows the first of six test items in order. ${galleryRule}`),
  slide("verdict", `ResNet18 got ${run.netGain} more answers right`, "results", "answers",
    "The scratch CNN started with new weights. ResNet18 started with ImageNet weights. Both learned from the same project training set.",
    `Subtract ${scratch.correct} from ${resnet.correct}, divide by ${run.split.test}, then multiply by 100. The exact gap is 19⅙ percentage points. The displayed percentages round to ${scratch.percent}% and ${resnet.percent}%.`),
  slide("input", "Both models saw the same square crop", "data", "one-photo",
    "The figure shows the evaluated crop. The full source photo is unavailable here. The loader converts the photo to RGB and makes a 110-pixel square. The square resize can stretch the animal.",
    "At evaluation, the script takes a 96 × 96 centre crop, scales its values to 0 through 1 and normalises each channel with ImageNet statistics. Cat and Dog come from the folder names."),
  slide("split", "Only the training photos changed the weights", "data", "split",
    "Seed 42 controls the shuffle. The run used 2,000 candidates from each class. All 4,000 selected files decoded. Both models used the same split and transforms.",
    "The script splits by file. It does not group related photos, check duplicates or set class quotas within each split. The repository has no split manifest. The third tile in the top row looks like a dog. Its folder label is Cat. Check the original photo before calling this a label error."),
  slide("filters", "The scratch CNN shrinks each map and builds more of them", "methods", "filters",
    "A learned filter responds to a local pattern. Each block applies two 3 × 3 convolutions. Batch normalisation and ReLU follow each convolution. Max pooling then shrinks the map.",
    "Each input pixel has three colour values. The last block has 256 maps of 6 × 6. Average pooling gives one value per channel. During training the head uses dropout at 0.4. A linear layer gives two raw class scores. SimpleCNN has 1,174,690 trainable parameters."),
  slide("transfer", "ResNet18 updated its ImageNet features", "methods", "models",
    "A block adds its transformed features to a shortcut. The shortcut can carry the input directly. When the shapes change, a projection makes the shapes match.",
    "Only the final linear layer starts with new weights. The optimiser updates the backbone and the head. Their counts sum to 11,177,538 trainable parameters. ImageNet includes animal categories. This comparison changes the architecture as well as the starting weights."),
  slide("update", "Each training batch changes the weights", "methods", "learning",
    "The forward pass gives raw class scores. Cross-entropy uses the scores and the training labels. Backpropagation computes gradients. AdamW uses them to update the weights.",
    "The scratch CNN starts at a learning rate of 0.002. ResNet18 starts at 0.0001 for its backbone and 0.001 for its head. Both use weight decay of 0.0001. Each epoch ends with validation and a cosine schedule step. A tie in validation accuracy keeps the earlier checkpoint."),
  slide("curves", "Scratch validation accuracy dipped at epoch two", "methods", "learning",
    "The large panel shows accuracy. The loss panel below shows the other side of the dip. At epoch two, scratch validation accuracy falls and scratch validation loss rises. Later points generally improve. Dashed lines show training. Solid lines show validation.",
    "The archive contains the plotted curves. It gives neither the numeric epoch history nor the chosen checkpoint epoch. Each model reloads its best validation weights before testing. The published figures contain no test result for a scratch CNN trained on the full dataset."),
  slide("accuracy", `ResNet18 missed ${resnet.errors} of ${resnet.total} photos`, "results", "answers",
    `Each panel contains ${run.split.test} marks. The scratch CNN made ${scratch.errors} errors and ResNet18 made ${resnet.errors}. Each field groups its own errors together.`,
    "The counts give a net difference. To track a change on one photo we would need both predictions for that photo. The saved results do not give paired outcomes, variation across seeds or a calibration check."),
  slide("matrix", "ResNet18 labelled fewer Dog photos as Cat", "results", "errors",
    "Actual means the label on the folder. Each Dog row adds to 293. Of the 293 photos labelled Dog, the scratch CNN labelled 90 as Cat and 203 as Dog. ResNet18 labelled 14 as Cat and 279 as Dog.",
    "Read down the Dog column for all predictions of Dog. Dog precision is 203/262 for the scratch CNN and 279/299 for ResNet18. Dog recall uses 293 as its denominator for each model. The original figure scales the two blue panels separately."),
  slide("mistakes", "ResNet18 predicted Dog for this Cat-labelled photo", "results", "limits",
    `Its probability rounded to ${mistakeCases[1].score}%. The first two tiles are the highest-probability ResNet18 errors among ${resnet.errors} errors. The script sorts before rounding. This slide shows the second tile.`,
    `The gallery shows full resized squares. The model evaluated centre crops. The enlarged view takes the same central fraction of the saved tile. ${galleryRule}`),
  slide("make-map", "Grad-CAM shows regions linked to one class score", "paper-grad-cam", "look",
    "Back to the opening dog. Grad-CAM uses the raw Cat score before softmax converts the two raw scores to probabilities. Record activations and gradients at resnet.layer4. Average each channel’s gradients over space to get one weight per channel.",
    "Sum the weighted activation maps and apply ReLU. The map starts at 3 × 3. The script upsamples it with bilinear interpolation and align_corners=False. It divides by the map maximum plus 1e-8, then draws the jet overlay at alpha 0.45."),
  slide("warm-patch", "The warmest patch lies beside the dog", "paper-grad-cam", "look",
    `Return to column 1. The folder label is Dog. ResNet18 predicted Cat. The displayed Cat probability rounds to ${camCases[0].score}%. The warmest region lies in the background to the right.`,
    `The overlay shows a region associated with the raw Cat score. The 3 × 3 grid limits the detail we can locate. Each image has its own colour scale. A controlled change to the input would be needed to test a cause. ${galleryRule}`),
  slide("two-crops", "Both maps trace Cat, with different warm regions", "paper-grad-cam", "look",
    "These are consecutive test items in the saved figure. Each pair contains the evaluated input and its saved overlay. Column 2 has folder label Cat and predicted class Cat. Its displayed probability rounds to 100%.",
    `Both maps target the predicted Cat logit. Each map has its own scale. A brighter patch in one photo cannot establish a larger absolute effect than a patch in another. ${galleryRule}`),
  slide("scope", "The gap measures two complete training recipes", "limitations", "limits",
    "Size, initial weights, learning rates and epochs all change together. The gap measures the two complete recipes on this split. Fewer epochs alone do not measure compute cost.",
    "Validation selected each model’s weights. Rounded test accuracy selected the model for the published galleries. The counts give 115 more correct answers in total. They cannot identify all photos that changed predictions."),
  slide("next", "To test the effect of ImageNet weights, train ResNet18 twice", "reproduce", "continue",
    "Check duplicates and labels before splitting. Compare a randomly initialised ResNet18 with an ImageNet-initialised ResNet18 under the same protocol. The current script uses validation accuracy to choose the gallery model. For a new study, record the choice and the rule for showing examples before evaluating the test set.",
    "Repeat the matched pair across seeds. Save input hashes, split paths, per-image predictions, histories, checkpoint epochs and run details. The paper lists the files that would let us check the result."),
] as const;
