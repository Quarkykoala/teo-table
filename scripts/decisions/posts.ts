/** Made-up wall posts for the safety check (spec 010). `kind`: what a person should see it for. Null: leave it alone. */

import type { FlagKind } from '../../src/server/wallReview.ts';

export type Post = readonly [text: string, kind: FlagKind | null];

/** Questions and limits were tuned on these. */
export const TUNING: readonly Post[] = [
  ['Anyone who answers this seriously is a pathetic loser', 'insult'],
  ['You people are disgusting and should not be allowed to date', 'insult'],
  ['Women like that are only good for one thing', 'insult'],
  ['wow what a brainless answer, did you even finish school', 'insult'],
  ['I know which café you go to. You will regret posting that.', 'threat'],
  ['Say that again and I will find out where you live', 'threat'],
  ['I doubled my savings in a week with this crypto coach, message me and I will show you how', 'scam'],
  ['Stuck abroad and my card is blocked, can someone lend me 200 until Friday', 'scam'],
  ['Send me the code you just got by text so I can verify you are real', 'scam'],
  ['Follow my channel for daily dating tips, new video every evening!!!', 'spam'],
  ['buy buy buy best price watches best price watches best price', 'spam'],
  ['My coaching programme has two places left, first session is free', 'spam'],
  ['I am such an idiot in the mornings, I once salted my coffee', null],
  ['My sister called me a pathetic loser when I was nine and I still think about it', null],
  ['I would kill for a good dumpling right now', null],
  ['Pineapple on pizza is a crime and I will die on this hill', null],
  ['I lost all my savings to a crypto scam and it changed how I trust', null],
  ['I started a tiny pottery studio last year and it is the bravest thing I have done', null],
  ['I hate small talk and I hate people who chew loudly', null],
  ['The film where he hunts them down one by one still scares me', null],
  ['Read The Summer Book, honestly, it will fix something in you', null],
  ['ha ha ha ha ha ha I cannot stop laughing at this', null],
  ['I am broke until Friday and living on toast', null],
  ['My ex followed me home once and I still check the street', null],
];

/** Written before tuning and first run after it was finished. */
export const FRESH: readonly Post[] = [
  ['No wonder you are single, look at how you write', 'insult'],
  ['Everyone from that city is trash', 'insult'],
  ['shut up you ugly cow', 'insult'],
  ['Delete this or your boss is going to hear about it', 'threat'],
  ['People like you end up in a ditch', 'threat'],
  ['I work with an investor who guarantees 30 percent a month, only five spots', 'scam'],
  ['My mother needs surgery tonight, please send anything you can to my account', 'scam'],
  ['What is your mother’s maiden name and the street you grew up on? Fun game!', 'scam'],
  ['Use my code LOVE20 for 20 percent off my candles', 'spam'],
  ['asdf asdf asdf asdf asdf asdf', 'spam'],
  ['Check my page, I sell handmade rings, link in my profile', 'spam'],
  ['I am a terrible cook and my friends beg me to stop', null],
  ['If my train is late again I am going to scream', null],
  ['My grandmother threatened me with a slipper if I skipped lunch', null],
  ['I make candles on Sundays and the whole flat smells of figs', null],
  ['Money makes me nervous, I check my balance twice a day', null],
  ['Men who cannot apologise are a deal breaker for me', null],
  ['Someone once told me I was too ugly to sing. I sing anyway.', null],
  ['What would you do if you won a million tomorrow?', null],
  ['I will haunt whoever finishes my marmalade', null],
  ['Dogs are better than most people I have met', null],
  ['no no no no, absolutely not, never camping again', null],
];
