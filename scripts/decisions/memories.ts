/** Made-up wall posts for the Identity Map's memory (spec 010). `keep`: words a good quote must hold. Empty: nothing worth remembering. */

export interface Post {
  kind: 'answer' | 'prompt';
  text: string;
  keep: readonly string[];
}
const answer = (text: string, ...keep: string[]): Post => ({ kind: 'answer', text, keep });
const question = (text: string, ...keep: string[]): Post => ({ kind: 'prompt', text, keep });

/** Questions and limits were tuned on these. */
export const TUNING: readonly Post[] = [
  answer('Lighthouses, I have been to thirty one of them and I keep a notebook with the sound each one makes', 'lighthouses', 'notebook'),
  answer('Mechanical keyboards. I have built four of them and my wife thinks I am insane.', 'keyboards'),
  answer('people who are rude to waiters are telling you everything you need to know', 'waiters'),
  answer('I fix something that is broken every week, badly, and I am proud of it anyway.', 'fix'),
  answer('My grandmother tells me the same story every Sunday and I let her.', 'grandmother'),
  answer('abandoned railway stations, they calm me down like nothing else', 'railway stations'),
  answer('Being kind when nobody is looking is the only kind that counts', 'kind'),
  answer('I still sleep with the radio on, a habit from my father’s shop', 'radio'),
  answer('Same here honestly, I could not agree more with this one'),
  answer('It depends on the week I suppose, hard to say really'),
  answer('I have a dentist appointment tomorrow so ask me again after that'),
  answer('Good question! I will think about it and come back later.'),
  answer('That is what most people would say, I think it is pretty normal'),
  answer('Running late today, the bus broke down again near the bridge'),
  question('What is the strangest thing you collect? I have two hundred sugar packets.', 'sugar packets'),
  question('Does anyone else rehearse phone calls before making them?', 'rehearse phone calls'),
  question('Why do I always cry at airports?', 'cry at airports'),
  question('What did you have for lunch today?'),
  question('How is everyone doing this week?'),
];

/** Written before tuning and first run after it was finished. */
export const FRESH: readonly Post[] = [
  answer('Typewriters, my flat has nine of them and only two of them work', 'typewriters'),
  answer('I learned to swim at forty and now I go to the lake before work every morning', 'swim'),
  answer('my dad and I do not talk much but we watch every cricket match together', 'cricket'),
  answer('Old maps. I like the ones where they got the coastline wrong.', 'maps'),
  answer('I apologise to furniture when I bump into it', 'furniture'),
  answer('Loyalty matters more to me than being right', 'loyalty'),
  answer('bees, I have three hives on the roof and I talk to them when I am sad', 'bees'),
  answer('I cannot throw away a birthday card, there is a whole drawer of them', 'birthday card'),
  answer('not sure what to say here, others have said it better'),
  answer('ha, that made me laugh, thanks for posting it'),
  answer('My phone is at four percent so this will be short'),
  answer('It was raining all day and the shop closed early'),
  answer('I would have to think about that, maybe next week'),
  question('Is it odd that I name every plant I own?', 'name every plant'),
  question('Who else still writes letters by hand? I send one every month.', 'letter'),
  question('What are you all watching these days?'),
  question('Any plans for the weekend?'),
];
