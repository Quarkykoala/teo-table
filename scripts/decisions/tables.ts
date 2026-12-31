/** Made-up pairs of table answers (spec 010). 2: they clearly go together. 1: something in common. 0: nothing, a clash, or no real answer. */

export type Table = readonly [prompt: string, a: string, b: string, closeness: 0 | 1 | 2];

const SMELL = 'What is a smell that brings back a good memory?';
const ANNOYS = 'What is a tiny thing that instantly annoys you?';
const AFTERNOON = 'What would you do with a completely free afternoon?';
const RELAXED = 'What kind of person do you feel most relaxed around?';
const RAINY = 'What is your ideal way to spend a rainy evening?';
const LEARN = 'What is one thing you want to get better at?';

/** Questions and limits were tuned on these. */
export const TUNING: readonly Table[] = [
  [SMELL, 'Rain on hot pavement, it means the summer finally broke', 'That first storm after weeks of heat, when the ground exhales', 2],
  [SMELL, 'My grandfather’s pipe tobacco, he let me fill it for him', 'The cupboard in my nan’s hallway, wool and mothballs', 2],
  [SMELL, 'Fresh paint, because it meant we were moving again', 'Petrol stations at night on family road trips', 1],
  [SMELL, 'My grandfather’s pipe tobacco, he let me fill it for him', 'I do not really notice smells to be honest', 0],
  [ANNOYS, 'People who play videos out loud on the bus', 'Speakerphone calls in a quiet train, use headphones please', 2],
  [ANNOYS, 'When someone leaves one sip of milk in the carton', 'An empty toilet roll that nobody replaced', 2],
  [ANNOYS, 'People who are early and make you feel late', 'People who are late and laugh about it', 0],
  [ANNOYS, 'Wet sleeves after washing my hands', 'Politics on every single channel', 0],
  [AFTERNOON, 'Phone off, a book, and nobody asking where I am', 'I would vanish into the library and tell no one', 2],
  [AFTERNOON, 'Phone off, a book, and nobody asking where I am', 'Call everyone I know and end up at a huge barbecue', 0],
  [AFTERNOON, 'Walk until I am lost and find a new café', 'Take the wrong bus on purpose and see where it goes', 2],
  [AFTERNOON, 'I would finally clean the oven, it haunts me', 'Drive to the coast and eat chips in the car', 1],
];

/** Written before tuning and first run after it was finished. */
export const FRESH: readonly Table[] = [
  [RELAXED, 'Someone who does not need me to be funny all the time', 'People you can sit next to and say nothing at all', 2],
  [RELAXED, 'My sister, she has seen me at my worst and stayed', 'Old friends who knew me before I had a job title', 2],
  [RELAXED, 'Loud people, they fill the room so I can rest', 'Anyone quiet, noise wears me out', 0],
  [RELAXED, 'Dog owners, they talk to strangers without it being odd', 'People who say what they mean', 1],
  [RAINY, 'Soup on the stove and the window open so I can hear it', 'Blanket, lamp, something bubbling in a pot, no plans', 2],
  [RAINY, 'I go out in it, always, and come back soaked and happy', 'Staying in is the whole point, I would never go outside', 0],
  [RAINY, 'An old black and white film I have seen ten times', 'The same comfort movie every time it pours', 2],
  [RAINY, 'idk nothing really', 'Soup on the stove and the window open so I can hear it', 0],
  [LEARN, 'Saying no without writing three paragraphs of apology', 'I want to stop saying yes to things I dread', 2],
  [LEARN, 'Cooking for one without wasting half of it', 'Swimming properly, not just surviving in the pool', 1],
  [LEARN, 'Listening, I tend to plan my reply while people talk', 'Letting people finish their sentence, I jump in too much', 2],
  [LEARN, 'Making more money, everything else can wait', 'Working less, no job is worth my evenings', 0],
];
