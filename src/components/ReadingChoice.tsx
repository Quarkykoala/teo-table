/** “Let AI read what I write”: the wording members say yes to. Raise READING_VERSION when it changes in a way that matters (spec 010). */

export const READING_TITLE = 'Let AI read what I write';

export function ReadingText() {
  return (
    <>
      <p className="help-text">
        If you say yes, we send your words to Google’s Gemini, through a service called OpenRouter. It chooses quotes for
        your map, connects them and picks your next question. It also looks for what you have in common with other
        members who said yes, and suggests questions on the wall. It only picks and scores. It never writes anything.
      </p>
      <p className="help-text">
        <strong>What we send:</strong> your full answers to map questions, the quotes on your map, and what you post on the wall
        under your name, earlier posts too. We don’t add your name.
      </p>
      <p className="help-text">
        <strong>What we never send:</strong> private chats, table answers, questions from the nightly drop and anonymous
        posts.
      </p>
      <p className="help-text">
        It’s your choice, and everything works without it. You can turn it off on this page at any time. We then stop
        sending and delete what it worked out about you. Your map and its quotes stay. What was already sent can’t be
        taken back.
      </p>
    </>
  );
}
