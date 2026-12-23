import { camCases, mistakeCases, models, run, stages } from "./run.ts";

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
const pixels = (run.imgSize ** 2).toLocaleString("en-GB");
const lastShape = stages.scratch[3].shape.split(" × ").map(Number);
const values = lastShape.reduce((a, b) => a * b, 1).toLocaleString("en-GB");

export const slides = [
  slide("cat-or-dog", "Two models learned to tell cats from dogs", "data", "one-photo",
    "Keep this dog in mind. Both models took a square crop. We have a saved answer for this photo from ResNet18. Ask the audience what they see before showing the answer.",
    "CNN stands for convolutional neural network. It learns filters that respond to patterns in an image. The figure shows the input from the first of six test items in order. The script chose the gallery model by rounded test accuracy."),
  slide("verdict", `ResNet18 got ${run.netGain} more answers right`, "results", "answers",
    "The scratch CNN started with new weights. ResNet18 started with ImageNet weights. Both learned from the same project training set.",
    `The counts give the exact gap. Subtract ${scratch.correct} from ${resnet.correct}, divide by ${run.split.test}, then multiply by 100. The published percentages round to ${scratch.percent}% and ${resnet.percent}%. We will return to the mistakes behind the totals.`),
  slide("input", "Both models saw the same square crop", "data", "one-photo",
    "This column shows the evaluated crop. The full source photo is unavailable here. The loader converts the photo to RGB and makes a 110-pixel square. The square resize can change the proportions.",
    "At evaluation, the script takes a 96 × 96 centre crop, scales its values and normalises each channel with ImageNet statistics. Cat and Dog come from the folder names."),
  slide("split", "Only the training photos changed the weights", "data", "split",
    "Seed 42 controls the shuffle. The run used 2,000 candidates from each class. All 4,000 selected files decoded. Both models used the same split and transforms.",
    "The script splits by file without grouping, a duplicate check or stratification. Related photos could land in different sets. The repository has no split manifest. The training preview uses folder labels. Its third tile in the top row looks dog-like despite its Cat label."),
  slide("filters", `${pixels} pixels in, ${values} feature values out`, "methods", "filters",
    "A learned filter responds to a local pattern. Each block applies two 3 × 3 convolutions. Batch normalisation and ReLU follow each convolution. Max pooling then shrinks the map.",
    "After four blocks, average pooling gives one value per channel. During training the head uses dropout at 0.4. A linear layer gives the two class scores. SimpleCNN has 1,174,690 trainable parameters."),
  slide("transfer", "ResNet18 updated its ImageNet features", "methods", "models",
    "A block adds its transformed features to a shortcut. The shortcut can carry the input directly. When the shapes change, a projection makes the shapes match.",
    "Only the final linear layer starts with new weights. The optimiser updates the backbone and the head. Their counts sum to 11,177,538 trainable parameters. ImageNet includes animal categories. This comparison changes the architecture as well as the starting weights."),
  slide("update", "Each training batch changes the weights", "methods", "learning",
    "The forward pass gives class scores. Cross-entropy uses the scores and the training labels. Backpropagation computes gradients. AdamW uses them to update the weights.",
    "The scratch CNN starts at a learning rate of 0.002. ResNet18 starts at 0.0001 for its backbone and 0.001 for its head. Both use weight decay of 0.0001. The script checks validation accuracy before the cosine schedule lowers the rates after each epoch. A tie in validation accuracy keeps the earlier checkpoint."),
  slide("curves", "Scratch validation accuracy dipped at epoch two", "methods", "learning",
    "Read loss on the left and accuracy on the right. Both plots use epoch on the horizontal axis. Scratch validation loss rises and accuracy falls at epoch two. Later points generally improve.",
    "The saved chart records the trend. The repository has no numeric epoch history or chosen checkpoint epoch. The script reloads each model's best validation weights before testing. The published figures contain no test result for a scratch CNN trained on the full dataset."),
  slide("accuracy", `ResNet18 missed ${resnet.errors} of ${resnet.total} photos`, "results", "answers",
    "The two bars start at zero and share the same 600 test photos. The displayed percentages are rounded. The matrix counts give the exact fractions.",
    "A higher total gives a net gain. To track a change on one photo we would need both predictions for that photo. The saved results do not give paired outcomes, variation across seeds or a calibration check."),
  slide("matrix", "ResNet18 called fewer dogs cats", "results", "errors",
    "Each Dog row adds to 293. Read across for actual dogs. The scratch CNN called 90 dogs cats and 203 dogs dogs. ResNet18 called 14 dogs cats and 279 dogs dogs.",
    "Read down the Dog column for all predictions of Dog. Dog precision is 203/262 for the scratch CNN and 279/299 for ResNet18. Dog recall uses 293 as its denominator for each model. The original figure scales the two blue panels separately."),
  slide("mistakes", `This cat received a Dog score that rounds to ${mistakeCases[1].score}%`, "results", "limits",
    "The first two tiles are the highest-scoring ResNet18 errors among 34 errors. The script sorts by maximum softmax score before rounding. Both scores round to 100%. This slide shows the second tile.",
    "The gallery shows full resized squares. The model evaluated centre crops. A detail near an edge could fall outside that crop. The gallery model was chosen using rounded test accuracy."),
  slide("make-map", "Grad-CAM traces one predicted class score", "paper-grad-cam", "look",
    "Start from the predicted class logit. Record activations and gradients at resnet.layer4. Average each channel's gradient over space to get one weight per channel.",
    "Sum the weighted activation maps and apply ReLU. Here the map starts at 3 × 3. The script upsamples it with bilinear interpolation and align_corners=False. It divides by the map maximum plus 1e-8, then draws the jet overlay at alpha 0.45."),
  slide("warm-patch", "The warmest patch lies beside the dog", "paper-grad-cam", "look",
    `Return to column 1. The folder label says Dog. ResNet18 picked Cat. Its softmax score for Cat rounds to ${camCases[0].score}%. The warmest region lies in the background to the right.`,
    "The overlay shows a region associated with the Cat score. The 3 × 3 grid limits the detail we can locate. Each image has its own colour scale, so the same colour can represent different values in different images. A controlled change to the input would be needed to test a cause. Rounded test accuracy selected ResNet18 for this gallery."),
  slide("two-crops", "Both maps trace Cat, with different warm regions", "paper-grad-cam", "look",
    "These are consecutive test items in the saved figure. Each pair contains the evaluated input and its saved overlay. Column 2 has folder label Cat and predicted class Cat. Its displayed score rounds to 100%.",
    "Both maps target the predicted Cat logit. Each map has its own scale. A brighter patch in one photo cannot establish a larger absolute effect than a patch in another. This gallery shows ResNet18, selected by rounded test accuracy."),
  slide("scope", "The gap measures two complete training recipes", "limitations", "limits",
    "Size, initial weights, learning rates and epochs all change together. The gap measures the two complete recipes on this split. Fewer epochs alone do not measure compute cost.",
    "Validation accuracy selected each model's saved weights. The script then used rounded test accuracy to choose the model for the galleries. The counts give 115 more correct answers in total. They cannot identify all photos that changed predictions."),
  slide("next", "A repeat can test what changed the result", "reproduce", "continue",
    "Check duplicates and labels before splitting. Compare a randomly initialised ResNet18 under a matched protocol. Choose the model and the gallery rule on validation, then evaluate on the untouched test set.",
    "Repeat across seeds. Save input hashes, split paths, per-image predictions, histories, checkpoint epochs and run details. The paper lists the files that would let us check the result."),
] as const;
