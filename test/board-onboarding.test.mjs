import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const guide = fs.readFileSync(new URL('../docs/project-board.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const section = guide.split('### Give your AI the board\n')[1]?.split('### Board workflow\n')[0] ?? '';
const prompt = section.match(/```text\n([\s\S]*?)\n```/)?.[1] ?? '';
const words = prompt.replace(/\s+/g, ' ');

test('the board onboarding prompt names its read and write tools', () => {
  assert.ok(prompt, 'provide one copyable text prompt');
  assert.match(prompt, /get_board_state/);
  assert.match(prompt, /update_board/);
  assert.match(prompt, /render_board/);
});

test('the onboarding prompt uses generic board and actor placeholders', () => {
  assert.match(prompt, /<absolute path to the board state file>/);
  assert.match(prompt, /<stable actor label for this chat>/);
  assert.doesNotMatch(prompt, /[A-Za-z]:[\\/]|https?:\/\/|@\w+\.\w+/);
});

test('the onboarding prompt asks for an unresolvable board rather than searching disk', () => {
  assert.match(words, /reference is missing or cannot be resolved/);
  assert.match(words, /ask for the state-file reference/);
  assert.match(words, /summary before planning, searching project files or reporting status/);
  assert.match(words, /Read selected tickets with cards, not the entire state file/);
});

test('the onboarding prompt keeps the activity timeline optional and explains continuation', () => {
  assert.match(words, /If you need to know what happened earlier across the board, call get_board_activity/);
  assert.match(words, /Pass nextCursor as cursor for older events/);
  assert.match(words, /Stop when you have enough context or nextCursor is null/);
});

test('the onboarding prompt distinguishes assignment, implementation and review', () => {
  assert.match(words, /Claim when you actually begin or resume implementation, not when assigned/);
  assert.match(words, /Reviewing someone else's work does not require an implementation claim/);
  assert.match(words, /never review your own work/);
  assert.match(words, /extend a declared deadline before it expires/);
});

test('the onboarding prompt covers decisions and revision-specific observed proof', () => {
  assert.match(words, /Record a new choice or replacement with its source and affected tickets/);
  assert.match(words, /not only in a comment/);
  assert.match(words, /current revision/);
  assert.match(words, /revalidate proof when a requirement changes/);
  assert.match(words, /A successful build is not evidence that an interface works/);
});

test('onboarding distinguishes steering from installed automation and authority', () => {
  assert.match(section, /does not install hooks or continuously wake an idle AI/);
  assert.match(section, /#wake-the-chat/);
  assert.match(words, /Never edit raw board JSON, change policy, install hooks or perform release actions as a workaround/);
  assert.match(words, /discussion rooms only if enabled and useful, never as ticket approval/);
});
