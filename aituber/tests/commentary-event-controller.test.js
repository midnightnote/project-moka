import test from 'node:test';
import assert from 'node:assert/strict';
import { AvatarController } from '../src/AvatarController.js';
import { CommentaryEventController } from '../src/CommentaryEventController.js';
import { applyAudioMouthOpen } from '../src/audio-amplitude.js';

class RecordingRenderer {
  applied = [];
  mount() {}
  applyState(state) { this.applied.push(state); }
  destroy() {}
}

const GAME_RECT = Object.freeze({ left: 0, top: 0, width: 960, height: 540 });

function mountedRuntime() {
  const renderer = new RecordingRenderer();
  const avatar = new AvatarController({ renderer }).mount({ container: {}, model: {} });
  const commentary = new CommentaryEventController({ avatar });
  return { renderer, avatar, commentary };
}

test('sample ChatGPT commentary event drives emotion, gaze, speaking without leaking metadata', () => {
  const { renderer, commentary } = mountedRuntime();

  const state = commentary.start(
    {
      text: 'あ、こっちかな？',
      audioRef: 'voice://sample-001',
      emotion: 'curious',
      gazeTarget: { x: 720, y: 180 },
    },
    { gameRect: GAME_RECT },
  );

  assert.equal(state.speaking, true);
  assert.equal(state.mouthOpen, 0, 'audio amplitude owns mouthOpen after speech start');
  assert.equal(state.emotion, 'curious');
  assert.equal(state.gazeX, 0.5);
  assert.ok(Math.abs(state.gazeY - (-1 / 3)) < 1e-12);
  assert.equal(Object.hasOwn(state, 'text'), false);
  assert.equal(Object.hasOwn(state, 'audioRef'), false);

  const rendered = renderer.applied.at(-1);
  assert.deepEqual(rendered, state);
  assert.equal(Object.hasOwn(rendered, 'text'), false);
  assert.equal(Object.hasOwn(rendered, 'audioRef'), false);
});

test('audio mouth adapter preserves speaking across quiet frames until commentary end', () => {
  const { avatar, commentary } = mountedRuntime();

  commentary.start({ emotion: 'happy', gazeTarget: { x: 960, y: 0 } }, { gameRect: GAME_RECT });
  const withAudio = applyAudioMouthOpen(avatar, 0.72);
  assert.equal(withAudio.speaking, true);
  assert.equal(withAudio.mouthOpen, 0.72);
  assert.equal(withAudio.emotion, 'happy');
  assert.deepEqual([withAudio.gazeX, withAudio.gazeY], [1, -1]);

  const quietGap = applyAudioMouthOpen(avatar, 0);
  assert.equal(quietGap.speaking, true, 'a silent audio frame must not end the utterance');
  assert.equal(quietGap.mouthOpen, 0);
  assert.equal(quietGap.emotion, 'happy');
  assert.deepEqual([quietGap.gazeX, quietGap.gazeY], [1, -1]);

  const ended = commentary.end();
  assert.equal(ended.speaking, false);
  assert.equal(ended.mouthOpen, 0);
  assert.equal(ended.emotion, 'neutral');
  assert.deepEqual([ended.gazeX, ended.gazeY], [0, 0]);
});

test('updates after speech end are ignored so delayed events cannot restore pose', () => {
  const { renderer, commentary } = mountedRuntime();

  commentary.start({ emotion: 'happy', gazeTarget: { x: 960, y: 0 } }, { gameRect: GAME_RECT });
  const ended = commentary.end();
  const applyCountAfterEnd = renderer.applied.length;

  const delayed = commentary.update(
    { emotion: 'sad', gazeTarget: { x: 0, y: 540 } },
    { gameRect: GAME_RECT },
  );

  assert.deepEqual(delayed, ended);
  assert.equal(renderer.applied.length, applyCountAfterEnd);
  assert.equal(delayed.emotion, 'neutral');
  assert.deepEqual([delayed.gazeX, delayed.gazeY], [0, 0]);
});

test('a new speech starts from neutral/center so a missed previous end cannot leak pose', () => {
  const { commentary } = mountedRuntime();

  commentary.start({ emotion: 'sad', gazeTarget: { x: 0, y: 540 } }, { gameRect: GAME_RECT });
  const next = commentary.start({ text: '次の発話' });

  assert.equal(next.speaking, true);
  assert.equal(next.mouthOpen, 0);
  assert.equal(next.emotion, 'neutral');
  assert.deepEqual([next.gazeX, next.gazeY], [0, 0]);
});

test('non-number gaze coordinates are ignored without blocking valid emotion updates', () => {
  const { commentary } = mountedRuntime();

  commentary.start({ gazeTarget: { x: 960, y: 0 } }, { gameRect: GAME_RECT });
  for (const invalidX of [null, true, '', '720', Number.NaN, Number.POSITIVE_INFINITY]) {
    const updated = commentary.update(
      {
        emotion: 'surprised',
        gazeTarget: { x: invalidX, y: 270 },
      },
      { gameRect: GAME_RECT },
    );

    assert.equal(updated.speaking, true);
    assert.equal(updated.emotion, 'surprised');
    assert.deepEqual(
      [updated.gazeX, updated.gazeY],
      [1, -1],
      `invalid gaze x=${String(invalidX)} must not overwrite the current gaze`,
    );
  }
});

test('missing or invalid game geometry is isolated to gaze conversion', () => {
  const { commentary } = mountedRuntime();

  const noGeometry = commentary.start({ emotion: 'happy', gazeTarget: { x: 100, y: 100 } });
  assert.equal(noGeometry.emotion, 'happy');
  assert.deepEqual([noGeometry.gazeX, noGeometry.gazeY], [0, 0]);

  const invalidGeometry = commentary.update(
    { emotion: 'curious', gazeTarget: { x: 100, y: 100 } },
    { gameRect: { left: 0, top: 0, width: 0, height: 0 } },
  );
  assert.equal(invalidGeometry.emotion, 'curious');
  assert.deepEqual([invalidGeometry.gazeX, invalidGeometry.gazeY], [0, 0]);
});

test('incomplete payloads are safe and unknown emotion uses Avatar fallback', () => {
  const { commentary } = mountedRuntime();

  assert.doesNotThrow(() => commentary.start(null));
  const unchanged = commentary.update(undefined);
  assert.equal(unchanged.speaking, true);
  assert.equal(unchanged.emotion, 'neutral');

  const fallback = commentary.update({ emotion: 'not-supported' });
  assert.equal(fallback.emotion, 'neutral');
});

test('controller rejects a renderer-shaped object instead of depending on renderer internals', () => {
  assert.throws(
    () => new CommentaryEventController({ avatar: { applyState() {} } }),
    /avatar must implement setState\(\) and getState\(\)/,
  );
});