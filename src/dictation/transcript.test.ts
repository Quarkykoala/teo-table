import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shouldAbandonLive, shouldRedoAtStop } from './backlog.ts';
import { LiveTranscript, stripTrailingEllipsis } from './transcript.ts';

const words = (text: string) => text.split(' ').map((word) => ({ text: word }));

test('partial words are replaced by later partials and by commits', () => {
  const transcript = new LiveTranscript();
  transcript.apply([{ type: 'partial', open: words('two'), tail: words('tooth') }]);
  assert.equal(transcript.text(), 'two tooth');
  transcript.apply([{ type: 'partial', open: words('two lovers'), tail: [] }]);
  assert.equal(transcript.text(), 'two lovers');
  transcript.apply([{ type: 'commit', words: words('Two lovers.') }, { type: 'eou' }]);
  transcript.apply([{ type: 'partial', open: words('Who'), tail: [] }]);
  assert.equal(transcript.text(), 'Two lovers. Who');
  transcript.apply([{ type: 'replace', words: words('Two lovers, who') }]);
  assert.equal(transcript.text(), 'Two lovers, who');
});

test('the "cut off" ellipsis is removed only at the end', () => {
  assert.equal(stripTrailingEllipsis('and then...'), 'and then');
  assert.equal(stripTrailingEllipsis('and then…'), 'and then');
  assert.equal(stripTrailingEllipsis('well... yes.'), 'well... yes.');
});

test('live text is dropped only when the device falls behind the voice', () => {
  assert.equal(shouldAbandonLive(1, 0), false);
  assert.equal(shouldAbandonLive(9, 0), true);
  // Audio that piled up during the model download is allowed for.
  assert.equal(shouldAbandonLive(20, 15), false);
});

test('at stop, the whole recording is redone only when that is quicker than catching up', () => {
  assert.equal(shouldRedoAtStop(0.9, 2), false);
  assert.equal(shouldRedoAtStop(1.5, 2), true);
  assert.equal(shouldRedoAtStop(5, 60), false);
  assert.equal(shouldRedoAtStop(15, 60), true);
});
