/** Made-up people and wall questions for the wall order (spec 010). `story`: the questions they clearly have something to say about. */

export interface Person {
  quotes: readonly string[];
  /** In the order the wall would show them. */
  questions: readonly (readonly [text: string, story: boolean])[];
}

/** Questions and limits were tuned on these. */
export const TUNING: readonly Person[] = [
  {
    quotes: ['I name my sourdough starters', 'my grandmother’s dal recipe', 'I call my mum every evening', 'I cry at airport arrivals'],
    questions: [
      ['What car would you buy with no budget?', false], ['Which app do you delete and reinstall?', false],
      ['What dish tastes like home to you?', true], ['Do you believe in ghosts?', false],
      ['Who do you speak to most often?', true], ['What is the best goal you ever saw?', false],
      ['What last made you tear up?', true], ['Have you ever broken a bone?', false],
      ['What do you make when guests come over?', true], ['What would you ask an astronaut?', false],
      ['Which superpower is overrated?', false], ['What is on your desk right now?', false],
    ],
  },
  {
    quotes: ['long runs clear my head', 'I rebuilt my dad’s motorbike', 'I can’t throw away anything that can be mended', 'up before the sun, always'],
    questions: [
      ['What is your comfort film?', false], ['What do mornings look like for you?', true],
      ['Sweet or salty?', false], ['What did you last repair yourself?', true],
      ['Which language do you wish you spoke?', false], ['How do you get out of a bad mood?', true],
      ['What is your worst haircut story?', false], ['Did a parent pass a hobby on to you?', true],
      ['What is your go-to karaoke song?', false], ['Are you a cat person?', false],
      ['What would you name a boat?', false], ['Which word do you always misspell?', false],
    ],
  },
];

/** Written before tuning and first run after it was finished. */
export const FRESH: readonly Person[] = [
  {
    quotes: ['Lighthouses, I have been to thirty one of them', 'cold water fixes my mood', 'I keep every ticket stub', 'silence is not awkward'],
    questions: [
      ['Who was your first celebrity crush?', false], ['What is the strangest thing you travel for?', true],
      ['Is cereal a soup?', false], ['What do you hold on to for no good reason?', true],
      ['What game did you win too often as a child?', false], ['Could you spend a whole day without talking?', true],
      ['Which emoji do you overuse?', false], ['Sea or mountains, and why?', true],
      ['What is your phone wallpaper?', false], ['Which vegetable deserves better?', false],
      ['Do you fold or scrunch?', false], ['What is your typing speed?', false],
    ],
  },
  {
    quotes: ['I’m teaching myself Korean', 'puns are the highest form of humour', 'I changed careers at thirty-eight', 'my flat has more books than walls'],
    questions: [
      ['What is your favourite pizza topping?', false], ['What did you start later than most people?', true],
      ['Do you sleep with socks on?', false], ['Tell me your worst joke', true],
      ['Have you ever met someone famous?', false], ['Which word has no translation but should?', true],
      ['What colour is your front door?', false], ['Which novel would you hand to a stranger?', true],
      ['Do you like roller coasters?', false], ['What is the oldest shirt you own?', false],
      ['Beach holiday or ski holiday?', false], ['How many alarms do you set?', false],
    ],
  },
  {
    quotes: ['I tip well even when I’m broke', 'two rescue cats run my flat', 'my tomatoes won a village prize', 'I need an hour alone after any party'],
    questions: [
      ['Which decade had the best music?', false], ['What are you growing on your windowsill?', true],
      ['Can you drive a manual?', false], ['How do you recover after a big weekend?', true],
      ['Would you go to Mars?', false], ['Who is in charge in your home?', true],
      ['What is your star sign and do you care?', false], ['What tells you someone is a good person?', true],
      ['What was your first phone?', false], ['Do you read the news in the morning?', false],
      ['Which sport should be in the Olympics?', false], ['Do you like your middle name?', false],
    ],
  },
];
