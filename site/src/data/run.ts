import metrics from '../../../outputs/metrics.json';
import crops from '../../scripts/crops.json';

export const classes = ['Cat', 'Dog'] as const;
export type ModelId = 'scratch' | 'resnet';
export type FigureId = 1 | 2 | 3 | 4 | 5;
const revision = '83d2ec4c9ac7445228ddaed15098feaf79569d98';
const repo = 'https://github.com/Prasha0x0/cnn-cats-dogs.prashansa.com.np';
const blob = repo + '/blob/' + revision + '/';
export const links = {
  repo, site: 'https://cnn-cats-dogs.prashansa.com.np', author: 'https://prashansa.com.np/',
  colab: 'https://colab.research.google.com/github/Prasha0x0/cnn-cats-dogs.prashansa.com.np/blob/main/cnn_cats_dogs.ipynb',
  dataset: 'https://www.kaggle.com/datasets/shaunthesheep/microsoft-catsvsdogs-dataset',
  snapshot: repo + '/tree/' + revision, script: blob + 'cnn_cats_dogs.py',
  metrics: blob + 'outputs/metrics.json', outputs: repo + '/tree/' + revision + '/outputs',
  licence: blob + 'LICENSE', requirements: blob + 'requirements.txt'
} as const;

function stage(name: string, operation: string, shape: string, parameters: number) {
  return { name, operation, shape, parameters };
}
const block = 'Two 3 × 3 convolutions, each with batch normalization and ReLU. Then 2 × 2 max pooling.';
export const stages = {
  scratch: [
    stage('Block 1', block, '32 × 48 × 48', 10272), stage('Block 2', block, '64 × 24 × 24', 55680),
    stage('Block 3', block, '128 × 12 × 12', 221952), stage('Block 4', block, '256 × 6 × 6', 886272),
    stage('Head', 'Average pool, flatten, dropout 0.4 and linear layer.', '2 logits', 514)
  ],
  resnet: [
    stage('Stem', '7 × 7 convolution, batch normalization and ReLU give 64 × 48 × 48. Then max pooling.', '64 × 24 × 24', 9536),
    stage('layer1', 'Two residual blocks with identity shortcuts.', '64 × 24 × 24', 147968),
    stage('layer2', 'Two residual blocks. The first projects the shortcut.', '128 × 12 × 12', 525568),
    stage('layer3', 'Two residual blocks. The first projects the shortcut.', '256 × 6 × 6', 2099712),
    stage('layer4', 'Two residual blocks. The first projects the shortcut.', '512 × 3 × 3', 8393728),
    stage('Head', 'Average pool, flatten and new linear layer.', '2 logits', 1026)
  ]
} as const;

function keys(value: object, expected: string[]) {
  if (Object.keys(value).sort().join('|') !== [...expected].sort().join('|')) throw Error('Unexpected keys in metrics.json');
}
keys(metrics, ['images_used','broken_files_skipped','split','img_size','models','best_model']);
keys(metrics.split, ['train','val','test']);
keys(metrics.models, ['SimpleCNN (from scratch)','ResNet18 (transfer learning)']);
type Matrix = [[number, number], [number, number]];
function model(id: ModelId, name: string, sourceName: keyof typeof metrics.models, matrix: Matrix,
               epochs: number, expectedParameters: number, learningRates: readonly number[]) {
  keys(metrics.models[sourceName], ['test_accuracy']);
  const actual = matrix.map(row => row[0] + row[1]);
  const predicted = [0,1].map(i => matrix[0][i] + matrix[1][i]);
  const total = actual[0] + actual[1];
  const correct = matrix[0][0] + matrix[1][1];
  const accuracy = correct / total;
  const publishedAccuracy = metrics.models[sourceName].test_accuracy;
  const parameters = stages[id].reduce((sum, s) => sum + s.parameters, 0);
  if (parameters !== expectedParameters || total !== metrics.split.test || Number(accuracy.toFixed(4)) !== publishedAccuracy)
    throw Error('Published counts disagree for ' + id);
  const perClass = classes.map((label, i) => ({
    label, hits: matrix[i][i], actual: actual[i], predicted: predicted[i],
    precision: matrix[i][i] / predicted[i], recall: matrix[i][i] / actual[i]
  }));
  return { id, name, sourceName, matrix, actual, predicted, total, correct, errors: total - correct,
    accuracy, publishedAccuracy, percent: Number((100 * accuracy).toFixed(1)), perClass, parameters, epochs, learningRates };
}
// Counts transcribed from outputs/confusion_matrices.png. Rows are actual Cat and Dog.
export const models = [
  model('scratch', 'Scratch CNN', 'SimpleCNN (from scratch)', [[248,59],[90,203]], 10, 1174690, [0.002]),
  model('resnet', 'ResNet18', 'ResNet18 (transfer learning)', [[287,20],[14,279]], 3, 11177538, [0.0001,0.001])
] as const;
if (models[0].actual.some((n,i) => n !== models[1].actual[i]) ||
    Object.values(metrics.split).reduce((a,b) => a+b,0) !== metrics.images_used ||
    metrics.best_model !== models[1].sourceName) throw Error('Unexpected split or gallery model');
const netGain = models[1].correct - models[0].correct;
export const run = {
  revision, classes, seed: 42, imagesUsed: metrics.images_used, brokenFilesSkipped: metrics.broken_files_skipped,
  split: metrics.split, imgSize: metrics.img_size, decodedSide: Math.trunc(metrics.img_size * 1.15),
  maxPerClass: 2000, batchSize: 64, bestModel: metrics.best_model, netGain, gapPoints: 100 * netGain / metrics.split.test,
  backboneParameters: models[1].parameters - stages.resnet.at(-1)!.parameters,
  optimizer: 'AdamW', loss: 'Cross-entropy', weightDecay: 0.0001, schedule: 'CosineAnnealingLR',
  normalization: { mean: [0.485,0.456,0.406], std: [0.229,0.224,0.225] },
  augmentation: { scale: [0.7,1], ratio: [3/4,4/3], flip: 0.5, rotation: 10, jitter: 0.2 },
  defaults: { data: 'data/PetImages', out: 'outputs', maxPerClass: 0, imgSize: 128, epochsCnn: 15, epochsResnet: 4, batchSize: 64 },
  cam: { layer: 'layer4', side: 3, epsilon: 1e-8, alpha: 0.45 }
} as const;

function example<C extends number>(column: C, actual: typeof classes[number], predicted: typeof classes[number], score: number, observation: string) {
  return { column, actual, predicted, score, observation };
}
// Whole percentages are the rounded scores printed on the two figures.
export const camCases = [
  example(1,'Dog','Cat',56,'The warmest patch lies to the right of the dog.'),
  example(2,'Cat','Cat',100,'ResNet18 predicted Cat. Its displayed score rounds to 100%.'),
  example(3,'Cat','Cat',100,'The folder label and prediction both say Cat. The score rounds to 100%.'),
  example(4,'Cat','Cat',100,'This correct Cat prediction also has a score that rounds to 100%.'),
  example(5,'Cat','Cat',67,'ResNet18 predicted Cat with a score that rounds to 67%.'),
  example(6,'Dog','Dog',100,'This is the second dog in the six crops. ResNet18 predicted Dog.')
] as const;
export const mistakeCases = [
  example(1,'Cat','Dog',100,'The folder label says Cat. The Dog score rounds to 100%.'), example(2,'Cat','Dog',100,'This is the second error with a Dog score that rounds to 100%.'),
  example(3,'Cat','Dog',97,'The folder label says Cat. The Dog score rounds to 97%.'), example(4,'Dog','Cat',97,'The folder label says Dog. The Cat score rounds to 97%.'),
  example(5,'Dog','Cat',96,'The folder label says Dog. The Cat score rounds to 96%.'), example(6,'Dog','Cat',94,'The folder label says Dog. The Cat score rounds to 94%.'),
  example(7,'Cat','Dog',91,'The folder label says Cat. The Dog score rounds to 91%.'), example(8,'Cat','Dog',89,'A black cat lies on a pale floor.')
] as const;
export const trainingLabels = ['Dog','Dog','Cat','Cat','Dog','Cat','Cat','Dog','Cat','Cat','Dog','Cat','Dog','Cat','Dog','Cat'] as const;

const descriptions = [
  ['Training views','Sixteen training views show crops, flips and changes in colour. Some views have black corners.',
   'These views come from the first training batch. Folder names supply the labels.'],
  ['Learning curves','Loss and accuracy by epoch. Scratch validation accuracy dips at epoch two, then generally rises.',
   'Blue shows the scratch CNN for ten epochs. Ochre shows ResNet18 for three. Dashed lines show training. Solid lines show validation. The scratch validation loss rises at epoch two. These curves show training on the selected subset.'],
  ['Test counts','Actual classes form the rows. Predictions form the columns. The scratch CNN makes 149 errors and ResNet18 makes 34.',
   'Read Cat then Dog in each row. Scratch CNN: 248, 59 and 90, 203. ResNet18: 287, 20 and 14, 279. Each panel uses its own blue scale.'],
  ['Eight test errors','Eight ResNet18 errors in order of score. Each photo shows the full resized square before the centre crop.',
   'The script chose ResNet18 by rounded test accuracy. These are its eight highest scores among 34 errors. The script sorts scores before rounding. Each photo shows the full resized view before the centre crop.'],
  ['Saved Grad-CAM maps','Six test crops above their ResNet18 overlays. In column 1 the model calls a dog a cat. The warmest patch lies to its right.',
   'The script chose ResNet18 by rounded test accuracy. These are the first six test items in order. Each map has its own scale. Scores on the figure are rounded.']
];
function meta(id: FigureId) {
  const { file, width, height } = crops[id-1];
  const [title, alt, caption] = descriptions[id-1];
  return { id, file, width, height, title, alt, caption, original: '/originals/' + file, source: blob + 'outputs/' + file, photo: [1,4,5].includes(id) };
}
export const figureMeta = { 1:meta(1), 2:meta(2), 3:meta(3), 4:meta(4), 5:meta(5) };
