import test from 'node:test';
import assert from 'node:assert/strict';
import { IdleBlinkController } from '../src/motion/IdleBlinkController.js';

class FakeScheduler {
  constructor() {
    this.tasks = [];
    this.nextId = 1;
  }

  setTimeout = (callback, delay) => {
    const task = { id: this.nextId++, callback, delay, cleared: false };
    this.tasks.push(task);
    return task.id;
  };

  clearTimeout = (id) => {
    const task = this.tasks.find((item) => item.id === id);
    if (task) task.cleared = true;
  };

  activeTasks() {
    return this.tasks.filter((task) => !task.cleared);
  }

  runNext() {
    const index = this.tasks.findIndex((task) => !task.cleared);
    if (index < 0) throw new Error('no scheduled task');
    const [task] = this.tasks.splice(index, 1);
    task.callback();
    return task;
  }
}

function avatarRecorder() {
  const values = [];
  return {
    values,
    avatar: {
      setState(patch) {
        values.push(patch.blink);
        return patch;
      },
    },
  };
}

test('IdleBlinkController schedules one random idle timer and start is idempotent', () => {
  const scheduler = new FakeScheduler();
  const { avatar, values } = avatarRecorder();
  const randomValues = [0.5, 0.99, 0.5];
  const controller = new IdleBlinkController({
    avatar,
    randomFn: () => randomValues.shift() ?? 0.5,
    setTimeoutFn: scheduler.setTimeout,
    clearTimeoutFn: scheduler.clearTimeout,
  });

  controller.start();
  controller.start();
  assert.equal(controller.isRunning(), true);
  assert.equal(scheduler.activeTasks().length, 1);
  assert.equal(scheduler.activeTasks()[0].delay, 4000);

  scheduler.runNext();
  assert.deepEqual(values, [1]);
  assert.equal(scheduler.activeTasks()[0].delay, 135);

  scheduler.runNext();
  assert.deepEqual(values, [1, 0]);
  assert.equal(scheduler.activeTasks()[0].delay, 110);

  scheduler.runNext();
  assert.equal(scheduler.activeTasks().length, 1);
  assert.equal(scheduler.activeTasks()[0].delay, 4000);
});

test('starting auto mode during blinkOnce preserves the active one-shot cycle', () => {
  const scheduler = new FakeScheduler();
  const { avatar, values } = avatarRecorder();
  const controller = new IdleBlinkController({
    avatar,
    timing: { doubleBlinkProbability: 0 },
    randomFn: () => 0.5,
    setTimeoutFn: scheduler.setTimeout,
    clearTimeoutFn: scheduler.clearTimeout,
  });

  controller.blinkOnce();
  assert.deepEqual(values, [1]);
  assert.equal(scheduler.activeTasks().length, 1);
  assert.equal(scheduler.activeTasks()[0].delay, 135);

  controller.start();
  assert.equal(controller.isRunning(), true);
  assert.equal(scheduler.activeTasks().length, 1);
  assert.equal(scheduler.activeTasks()[0].delay, 135);

  scheduler.runNext();
  assert.deepEqual(values, [1, 0]);
  assert.equal(scheduler.activeTasks()[0].delay, 110);
  scheduler.runNext();
  assert.equal(scheduler.activeTasks().length, 1);
  assert.equal(scheduler.activeTasks()[0].delay, 4000);
});

test('IdleBlinkController stop clears pending work and restores open eyes', () => {
  const scheduler = new FakeScheduler();
  const { avatar, values } = avatarRecorder();
  const controller = new IdleBlinkController({
    avatar,
    randomFn: () => 0,
    setTimeoutFn: scheduler.setTimeout,
    clearTimeoutFn: scheduler.clearTimeout,
  });

  controller.start();
  assert.equal(scheduler.activeTasks().length, 1);
  controller.stop();

  assert.equal(controller.isRunning(), false);
  assert.equal(scheduler.activeTasks().length, 0);
  assert.deepEqual(values, [0]);
});

test('IdleBlinkController destroy clears pending work and rejects future starts', () => {
  const scheduler = new FakeScheduler();
  const { avatar, values } = avatarRecorder();
  const controller = new IdleBlinkController({
    avatar,
    setTimeoutFn: scheduler.setTimeout,
    clearTimeoutFn: scheduler.clearTimeout,
  });

  controller.start();
  controller.destroy();

  assert.equal(scheduler.activeTasks().length, 0);
  assert.deepEqual(values, [0]);
  assert.throws(() => controller.start(), /destroyed/);
});

test('IdleBlinkController blinkOnce performs a single close/open cycle without enabling auto mode', () => {
  const scheduler = new FakeScheduler();
  const { avatar, values } = avatarRecorder();
  const controller = new IdleBlinkController({
    avatar,
    setTimeoutFn: scheduler.setTimeout,
    clearTimeoutFn: scheduler.clearTimeout,
  });

  controller.blinkOnce();
  assert.equal(controller.isRunning(), false);
  assert.deepEqual(values, [1]);

  scheduler.runNext();
  assert.deepEqual(values, [1, 0]);
  scheduler.runNext();
  assert.equal(scheduler.activeTasks().length, 0);
});

test('IdleBlinkController can express a low-probability double blink without overlapping timers', () => {
  const scheduler = new FakeScheduler();
  const { avatar, values } = avatarRecorder();
  const randomValues = [0, 0, 0.5];
  const controller = new IdleBlinkController({
    avatar,
    timing: {
      minIntervalMs: 2000,
      maxIntervalMs: 2000,
      doubleBlinkProbability: 1,
      doubleBlinkGapMs: 50,
    },
    randomFn: () => randomValues.shift() ?? 0.5,
    setTimeoutFn: scheduler.setTimeout,
    clearTimeoutFn: scheduler.clearTimeout,
  });

  controller.start();
  scheduler.runNext();
  assert.deepEqual(values, [1]);
  scheduler.runNext();
  assert.deepEqual(values, [1, 0]);
  assert.equal(scheduler.activeTasks()[0].delay, 160);
  scheduler.runNext();
  assert.deepEqual(values, [1, 0, 1]);
  assert.equal(scheduler.activeTasks().length, 1);
});

test('IdleBlinkController keeps at most one timer active across many automatic cycles', () => {
  const scheduler = new FakeScheduler();
  const { avatar } = avatarRecorder();
  const controller = new IdleBlinkController({
    avatar,
    timing: { doubleBlinkProbability: 0 },
    randomFn: () => 0.5,
    setTimeoutFn: scheduler.setTimeout,
    clearTimeoutFn: scheduler.clearTimeout,
  });

  controller.start();
  for (let index = 0; index < 240; index += 1) {
    assert.equal(scheduler.activeTasks().length, 1);
    scheduler.runNext();
    assert.ok(scheduler.activeTasks().length <= 1);
  }

  controller.stop();
  assert.equal(scheduler.activeTasks().length, 0);
});

test('IdleBlinkController rejects invalid timing ranges', () => {
  const { avatar } = avatarRecorder();
  assert.throws(
    () => new IdleBlinkController({ avatar, timing: { minIntervalMs: 6000, maxIntervalMs: 2000 } }),
    /maxIntervalMs must be greater than or equal to minIntervalMs/,
  );
});
