import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {
  computeSteps,
  nextStep,
  prevStep,
  STEP_INFO,
} from '../src/renderer/src/features/onboarding/steps';

describe('onboarding steps', () => {
  it('computes the minimal flow for major providers without tools or import', () => {
    const steps = computeSteps({
      needsModel: false,
      showTools: false,
      canImport: false,
    });

    assert.deepEqual(steps, ['welcome', 'appearance', 'connect', 'showcase']);
  });

  it('includes model, tools, and import in order when enabled', () => {
    const steps = computeSteps({
      needsModel: true,
      showTools: true,
      canImport: true,
    });

    assert.deepEqual(steps, [
      'welcome',
      'appearance',
      'connect',
      'model',
      'tools',
      'import',
      'showcase',
    ]);
  });

  it('skips model for major providers while keeping tools and import', () => {
    const steps = computeSteps({
      needsModel: false,
      showTools: true,
      canImport: true,
    });

    assert.deepEqual(steps, [
      'welcome',
      'appearance',
      'connect',
      'tools',
      'import',
      'showcase',
    ]);
  });

  it('navigates forward and backward across dynamic step lists', () => {
    const steps = computeSteps({
      needsModel: false,
      showTools: true,
      canImport: false,
    });

    assert.equal(nextStep(steps, 'welcome'), 'appearance');
    assert.equal(nextStep(steps, 'connect'), 'tools');
    assert.equal(nextStep(steps, 'tools'), 'showcase');
    assert.equal(nextStep(steps, 'showcase'), null);

    assert.equal(prevStep(steps, 'welcome'), null);
    assert.equal(prevStep(steps, 'showcase'), 'tools');
    assert.equal(prevStep(steps, 'tools'), 'connect');
    assert.equal(prevStep(steps, 'connect'), 'appearance');
  });

  it('defines labels for every step', () => {
    const steps = computeSteps({
      needsModel: true,
      showTools: true,
      canImport: true,
    });

    for (const s of steps) {
      assert.ok(STEP_INFO[s].label.length > 0);
    }
  });
});
