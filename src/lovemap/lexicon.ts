import type { Category } from './types.ts';

/** label, category, theme, trigger pattern (matched case-insensitively on word boundaries) */
type Entry = readonly [label: string, category: Category, theme: string, trigger: string];

/**
 * Specific entries come before generic ones: the first match claims its words,
 * so "filter coffee" never also becomes "coffee".
 */
export const LEXICON: readonly Entry[] = [
  // Nights, walks and quiet
  ['late-night walks', 'Rituals', 'night', 'walk(s|ing)? (when|while) (the |every)?(city|town|world|everyone|one)\'?s? (is )?(asleep|sleeping|sleeps|quiet)|(late[- ]?night|midnight|night) (walks?|strolls?|walking)|walk(ing|s)? (around |alone )?(at|late at) (night|midnight)'],
  ['night drives', 'Rituals', 'night', '(late[- ]?night|midnight|night|long) drives?|driving at night'],
  ['stargazing', 'Rituals', 'night', 'star[- ]?gazing|telescopes?|constellations?|watch(ing)? the stars'],
  ['early sunrises', 'Rituals', 'morning', 'sunrises?|wak(e|ing) up (at (five|six|5|6)|early)|early mornings?'],
  ['no-alarm mornings', 'Rituals', 'morning', '(no|without( an?)?|zero) alarms?( clock)?|sleep(ing)? in|sleep(ing)? late|wak(e|ing) up late'],
  ['afternoon naps', 'Rituals', 'morning', 'naps?|napping|siestas?'],
  ['phone-free days', 'Values', 'quiet', '(phone (is )?(off|away)|no phones?|without my phone|phone[- ]free|no screens?|digital detox)'],
  ['sitting in silence', 'Rituals', 'quiet', '(in|comfortable|total|complete) silence|do(ing)? (absolutely )?nothing|meditat(e|ion|ing)'],
  ['solo dates', 'Rituals', 'quiet', 'solo (dates?|movies?|dinners?|trips?)|eat(ing)? alone|movies? alone|being alone|my own company'],

  // Rain, sea, city
  ['rain recordings', 'Quirks', 'rain', '(record(ing|s)?|voice notes?) (of )?(the )?rain|rain (sounds?|recordings?)'],
  ['monsoon windows', 'Rituals', 'rain', 'monsoons?|rainy (days?|afternoons?)|watch(ing)? (the )?rain|when it rains|in the rain'],
  ['sea swims', 'Rituals', 'water', '(sea|ocean|open water|lake) swim(s|ming)?|swimming|surfing|swim'],
  ['beach evenings', 'Rituals', 'water', 'beach(es)?|by the sea|marine drive|sea ?face'],
  ['train rides to nowhere', 'Rituals', 'trains', 'train (rides?|journeys?)( to nowhere)?|(long|local|slow|sleeper) trains?|riding (the )?trains?'],
  ['window seats', 'Quirks', 'trains', 'window seats?|aisle seats?'],
  ['paper maps', 'Quirks', 'maps', '(paper|old|physical|hand[- ]?drawn) maps?|atlas(es)?|cartography'],
  ['getting lost on purpose', 'Rituals', 'maps', 'get(ting)? lost|wander(ing)?( around)?|no destination|explor(e|ing) (the )?(city|streets|neighbou?rhoods?)'],
  ['old buildings', 'Obsessions', 'city', 'architecture|old (buildings?|houses?|cinemas?)|brutalis(m|t)|art deco'],
  ['street photography', 'Obsessions', 'photo', 'street photo(graphy|s)?'],
  ['hill treks', 'Rituals', 'outdoors', 'treks?|trekking|hik(e|es|ing)|mountains?|camping'],
  ['cycling', 'Rituals', 'outdoors', 'cycling|bicycles?|bike rides?|biking'],
  ['birdwatching', 'Obsessions', 'animals', 'bird[- ]?(watching|ing|s)?|birds'],

  // Making and mending
  ['vintage cameras', 'Obsessions', 'photo', '(vintage|old|analog(ue)?|film) cameras?|film photography|polaroids?|yashica|leica|darkrooms?'],
  ['repairing old things', 'Rituals', 'repair', 'repair(ing|s)?|fix(ing)? (up )?(old|broken|things|stuff|radios?|watches)|restor(e|ing|ation)|mend(ing)?'],
  ['mechanical watches', 'Obsessions', 'repair', '(mechanical|vintage|old|automatic) watches|watchmaking|horology'],
  ['mechanical keyboards', 'Obsessions', 'repair', '(mechanical )?keyboards?|key ?caps'],
  ['pottery', 'Rituals', 'craft', 'pottery|ceramics?|clay'],
  ['knitting', 'Rituals', 'craft', 'knit(ting)?|crochet(ing)?|embroider(y|ing)|sewing'],
  ['sketching strangers', 'Quirks', 'craft', 'sketch(es|ing)?|doodl(e|es|ing)|drawing|water ?colou?rs?|painting'],
  ['origami', 'Obsessions', 'craft', 'origami|paper folding|lego'],
  ['handwritten letters', 'Values', 'writing', '(hand[- ]?written|writ(e|ing)|paper) (letters?|notes?|postcards?)|postcards?|fountain pens?|penpals?'],
  ['daily journaling', 'Rituals', 'writing', 'journal(ing|s)?|diar(y|ies)|morning pages'],
  ['bad poetry', 'Quirks', 'writing', 'poet(ry|s)?|poems?|haikus?|urdu couplets?|shayari'],
  ['typefaces', 'Obsessions', 'writing', 'fonts?|typefaces?|typography|lettering|calligraphy|comic sans|oxford comma'],

  // Books and stories
  ['Asimov', 'Obsessions', 'scifi', 'asimov|foundation series'],
  ['science fiction', 'Obsessions', 'scifi', 'science[- ]fiction|sci[- ]?fi|star (trek|wars)|dune|ursula le guin|le guin'],
  ['second-hand books', 'Rituals', 'books', '(second[- ]?hand|used|old) (books?|bookshops?|bookstores?)|(books?|page|pages) smell'],
  ['rereading favourites', 'Quirks', 'books', 're-?read(ing)?|same book'],
  ['murder mysteries', 'Obsessions', 'books', 'murder myster(y|ies)|detective (novels?|stories|shows?)|agatha christie|true crime|sherlock'],
  ['fantasy worlds', 'Obsessions', 'scifi', 'fantasy (books?|novels?|worlds?)|tolkien|lord of the rings|harry potter|hobbit'],
  ['comics and manga', 'Obsessions', 'books', 'comics?|manga|anime|graphic novels?|tintin|ghibli'],
  ['old films', 'Obsessions', 'film', '(old|classic|black and white|silent) (films?|movies?|cinema)|satyajit ray|kurosawa|guru dutt'],
  ['bad movies', 'Quirks', 'film', '(bad|terrible|worst|trashy|b[- ]grade) (movies?|films?|reality|tv)|reality (tv|shows?)'],
  ['subtitles always on', 'Quirks', 'film', 'subtitles?|captions on'],
  ['documentaries', 'Obsessions', 'film', 'documentar(y|ies)'],

  // Sound
  ['vinyl records', 'Obsessions', 'sound', 'vinyls?|records? (player|store|shop)s?|turntables?|cassettes?|mixtapes?'],
  ['old ghazals', 'Obsessions', 'sound', 'ghazals?|qawwalis?|old hindi songs?|kishore kumar|r\\.? ?d\\.? burman|lata mangeshkar'],
  ['one song on repeat', 'Quirks', 'sound', '(same|one) (song|album)( on (repeat|loop))?|songs? on (repeat|loop)'],
  ['learning an instrument', 'Rituals', 'sound', 'guitar|piano|ukulele|violin|tabla|sitar|drums?|flute|harmonium|synth(s|esi[sz]ers?)?'],
  ['jazz', 'Obsessions', 'sound', 'jazz|coltrane|miles davis|blues'],
  ['singing in the kitchen', 'Quirks', 'sound', 'sing(ing)? (in|while)|karaoke|shower singing'],
  ['podcasts', 'Rituals', 'sound', 'podcasts?|audiobooks?'],

  // Food and drink
  ['cold pizza breakfasts', 'Quirks', 'breakfast', 'cold pizza|leftover pizza|pizza for breakfast'],
  ['pineapple on pizza', 'Quirks', 'breakfast', 'pineapple'],
  ['breakfast for dinner', 'Quirks', 'breakfast', 'breakfast (for|at) (dinner|night)|cereal|pancakes?'],
  ['slow breakfasts', 'Rituals', 'breakfast', '(slow|long|big|late|lazy) (breakfasts?|brunch(es)?)|brunch'],
  ['sourdough', 'Rituals', 'cooking', 'sourdough|bak(e|ing) (bread|cakes?|cookies)|baking|fermenting|kombucha|kimchi'],
  ['grandmother recipes', 'Values', 'cooking', "(grand ?(mother|ma)|granny|nani|dadi|mother|mom|mum)('?s)? (recipes?|cooking|food|pickles?|dal)"],
  ['cooking for people', 'Values', 'cooking', 'cook(ing)? (for|a|something|elaborate|with)|cooking|biryani'],
  ['street food hunts', 'Rituals', 'cooking', 'street food|vada ?pav|pani ?puri|momos?|dosas?|chaat'],
  ['filter coffee', 'Rituals', 'drinks', '(filter|south indian|pour[- ]?over|hand[- ]?brewed) (coffee|kaapi)|kaapi|aeropress|espresso'],
  ['chai at odd hours', 'Rituals', 'drinks', 'chai|cutting chai|tea'],
  ['mango season', 'Obsessions', 'cooking', 'mango(es)?|alphonsos?'],
  ['hot sauce', 'Quirks', 'cooking', 'hot sauces?|chill?i oil|spicy'],

  // Play and curiosity
  ['crosswords', 'Rituals', 'puzzles', 'cross ?words?|sudoku|word games?|wordle|jigsaws?|puzzles?'],
  ['board games', 'Rituals', 'puzzles', 'board games?|catan|chess|scrabble|card games?|dungeons and dragons'],
  ['cosy video games', 'Obsessions', 'puzzles', 'video games?|stardew|zelda|minecraft|gaming|nintendo|playstation'],
  ['space missions', 'Obsessions', 'space', 'space (missions?|exploration|telescopes?)|isro|nasa|black holes?|astronomy|cosmology|planets?'],
  ['deep-sea creatures', 'Obsessions', 'animals', 'deep[- ]sea|octopus(es)?|jellyfish|squids?|whales?'],
  ['mushrooms', 'Obsessions', 'plants', 'mushrooms?|fungi|mycelium|moss'],
  ['too many houseplants', 'Quirks', 'plants', '(house ?)?plants?|gardening|garden|succulents?|bonsai'],
  ['language learning', 'Obsessions', 'words', 'learn(ing)? (a |new )?(languages?|japanese|korean|french|spanish|urdu|german|italian|tamil|marathi)|duolingo'],
  ['odd word origins', 'Obsessions', 'words', 'etymolog(y|ies)|word origins?|where words come from|dictionar(y|ies)'],
  ['Wikipedia rabbit holes', 'Quirks', 'words', 'wikipedia|rabbit holes?'],
  ['forgotten history', 'Obsessions', 'words', 'histor(y|ical)|museums?|ancient|archaeology|mythology'],
  ['street cats', 'Quirks', 'animals', '(street |stray )?(cats?|kittens?)'],
  ['other people’s dogs', 'Quirks', 'animals', "(street |stray |other people'?s |my )?(dogs?|pupp(y|ies))"],
  ['long-distance running', 'Rituals', 'outdoors', 'marathons?|running|jogging|long runs?'],
  ['weights and lifting', 'Rituals', 'outdoors', 'gym|lifting|weights|yoga|pilates|climbing|bouldering'],
  ['dancing badly', 'Quirks', 'sound', 'danc(e|es|ing)'],
  ['thrift finds', 'Rituals', 'repair', 'thrift(ing|ed)?|flea markets?|antiques?|chor bazaar'],

  // Values
  ['showing up early', 'Values', 'manners', '(ten |10 |five |5 |fifteen )?minutes early|(show(ing)? up|be(ing)?|arriv(e|ing)) (early|on time)|punctual(ity)?|be(ing)? late'],
  ['kindness to waiters', 'Values', 'manners', 'waiters?|service staff|tip(ping)? (well|people)|rude to'],
  ['saying it honestly', 'Values', 'honesty', 'honest(y)?|tell(ing)? the truth|direct(ness)?|blunt'],
  ['keeping small promises', 'Values', 'honesty', 'promises?|keep(ing)? your word|loyal(ty)?|reliab(le|ility)'],
  ['calling, not texting', 'Values', 'closeness', '(phone|voice) calls?|call(ing)? (people|instead|my|friends)|voice notes?'],
  ['old friendships', 'Values', 'closeness', '(old|childhood|school|oldest) friend(s|ships?)?'],
  ['Sunday family lunch', 'Values', 'closeness', 'family (lunch(es)?|dinners?|time|meals?)|lunch with (my )?(family|parents)'],
  ['volunteering', 'Values', 'closeness', 'volunteer(ing)?|community (work|kitchen)|teaching (kids|children)'],
  ['living with less', 'Values', 'quiet', 'minimalis(m|t)|own(ing)? less|buy(ing)? less|declutter(ing)?'],
  ['clean kitchen first', 'Quirks', 'manners', 'clean(ing)?|dishes|dishwasher|tidy(ing)?|toilet paper'],
  ['strong tab opinions', 'Quirks', 'puzzles', '(browser )?tabs|dark mode|light mode|tabs or spaces|vim'],

  // Broad entries, deliberately last. Rarity weighting makes these nearly worthless.
  ['coffee', 'Rituals', 'drinks', 'coffee|cappuccinos?|lattes?'],
  ['reading', 'Rituals', 'books', 'read(ing)?|books?|novels?|library|libraries'],
  ['music', 'Obsessions', 'sound', 'music|songs?|playlists?|concerts?|gigs?|albums?|bands?'],
  ['movies', 'Obsessions', 'film', 'movies?|films?|cinema|netflix|tv shows?|series'],
  ['travel', 'Obsessions', 'maps', 'travel(l?ing|s)?|trips?|vacations?'],
  ['food', 'Obsessions', 'cooking', 'food|eating out|restaurants?|noodles|pasta'],
  ['long walks', 'Rituals', 'outdoors', 'walks?|walking|strolls?'],
  ['cricket', 'Obsessions', 'sport', 'cricket|ipl|test match(es)?'],
  ['football', 'Obsessions', 'sport', 'football|soccer|premier league'],
  ['Formula One', 'Obsessions', 'sport', 'formula (one|1)|f1|grand prix'],
  ['racquet sports', 'Rituals', 'sport', 'badminton|tennis|squash|pickleball|table tennis'],
  ['friends', 'Values', 'closeness', 'friends?|friendship'],
];
