import assert from 'node:assert/strict';

const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const thinkingSelector = '.th-chat-composer-controls .th-thinking-picker-select';

/** Actual-App reasoning edges on the composer footer's separate thinking control,
 *  using the same isolated wire fixture as model selection. */
export async function thinkingScenarios(q) {
  const { page, frames } = q;
  const trigger = page.locator('.th-chat-composer-controls .th-model-picker-btn');
  const thinking = page.locator(thinkingSelector);
  const offered = () => thinking.evaluate(select => [...select.options].filter(option => !option.disabled).map(option => option.value));
  const settled = expected => page.evaluate(({ selector, expected }) => window.qaSignal(() =>
    document.querySelector(selector)?.value === expected), { selector: thinkingSelector, expected });

  for (const narrow of [false, true]) {
    for (const scenario of ['loading', 'empty', 'failed', 'unloaded', 'ultra', 'rejected']) {
      const scenarioId = 'thinking-' + scenario + '-' + (narrow ? 'mobile' : 'desktop');
      const shot = (state, name = `${scenarioId}-${state}.png`) =>
        q.shot(name, { scenario: scenarioId, state });
      // Given a reported session state independent of catalog availability.
      const reported = scenario === 'unloaded' ? '' : scenario === 'ultra' ? 'ultra' : 'high';
      await q.reset(narrow ? 390 : 1440, narrow ? 844 : 900, {
        reported, catalog: scenario === 'loading' ? null : [],
        catalogFailure: scenario === 'failed', rejectThinking: scenario === 'rejected',
      });
      const baseline = frames.length;
      assert.equal(await trigger.count(), 1);
      assert.equal(await thinking.count(), 1);
      assert((await trigger.textContent()).includes('provider-a/model-a'));
      assert.equal(await thinking.getAttribute('aria-label'), 'Thinking');
      assert.equal(await thinking.inputValue(), reported, reported ? 'reported level selected' : 'unloaded state does not fabricate off');
      assert.deepEqual(await offered(), scenario === 'ultra' ? [...levels, 'ultra'] : levels, 'every level offered without a catalog');
      assert.deepEqual(frames.slice(baseline).filter(f => f.type === 'chat.set'), []);
      await shot('initial');

      // When max is chosen, await the exact authoritative result.
      await page.evaluate(() => { window.qaControlPending = window.qaControl('set_thinking_level'); });
      await thinking.selectOption('max');
      const result = await page.evaluate(() => window.qaControlPending);
      const expected = scenario === 'rejected' ? reported : 'max';
      await settled(expected);
      // Then only one exact request was sent and the control reflects confirmation or rollback.
      const sets = frames.slice(baseline).filter(f => f.type === 'chat.set');
      assert.equal(sets.length, 1);
      assert.deepEqual(sets[0], { type: 'chat.set', sessionId: 'stored-a',
        requestId: result.requestId, thinkingLevel: 'max' });
      assert.equal(await thinking.inputValue(), expected);
      assert((await trigger.textContent()).includes('provider-a/model-a'), 'reasoning changes leave the model alone');
      const outcome = scenario === 'rejected' ? 'rollback-high' : 'confirmed-max';
      await shot(outcome, `${scenarioId}.png`);

      if (scenario === 'loading') {
        // Catalog hydration must not remount the focused control or change the selected level.
        await thinking.focus();
        await shot('before-catalog-hydration');
        await page.evaluate(() => { window.qaHydrated = window.qaSignal(() =>
          document.querySelector('.th-model-picker-label')?.textContent === 'Model A'); });
        q.deliver({ type: 'models', models: [{ provider: 'provider-a', modelId: 'model-a', name: 'Model A' }] });
        await page.evaluate(() => window.qaHydrated);
        assert(await thinking.evaluate(e => document.activeElement === e));
        assert.equal(await thinking.inputValue(), 'max');
        assert.equal(frames.slice(baseline).filter(f => f.type === 'chat.set').length, 1);
        await shot('catalog-hydrated');
      }
      q.results.push({ scenario: scenarioId, pass: true, reported, expected, result, sets });
    }
  }

  for (const narrow of [false, true]) {
    const scenario = `thinking-confirmed-followup-${narrow ? 'mobile' : 'desktop'}`;
    // Given initial high and a fixture configured to reject low, not max.
    await q.reset(narrow ? 390 : 1440, narrow ? 844 : 900, {
      reported: 'high', catalog: [], rejectThinkingLevel: 'low',
    });
    const baseline = frames.length;
    await page.evaluate(() => {
      window.qaConfirmationWire = [];
      window.addEventListener('qa:wire', event => {
        if (event.detail.sessionId === 'stored-a' && event.detail.requestId
          && ['ack', 'control.result', 'error'].includes(event.detail.type)) {
          window.qaConfirmationWire.push(event.detail);
        }
      });
    });
    let passed = false;
    try {
      await page.evaluate(() => { window.qaControlPending = window.qaControl('set_thinking_level'); });
      await thinking.selectOption('max');
      const accepted = await page.evaluate(() => window.qaControlPending);
      assert.equal(accepted.success, true);
      await settled('max');
      await q.shot(`${scenario}-max.png`, { scenario, state: 'max-before-followup' });

      // When another explicit change follows acceptance and terminal success.
      await page.evaluate(() => { window.qaControlPending = window.qaControl('set_thinking_level'); });
      await thinking.selectOption('low');
      const rejected = await page.evaluate(() => window.qaControlPending);
      await settled('max');

      // Then both requests reached the wire and rejection restores confirmed max.
      const sets = frames.slice(baseline).filter(frame => frame.type === 'chat.set');
      assert.equal(sets.length, 2);
      assert.deepEqual(sets, [
        { type: 'chat.set', sessionId: 'stored-a', requestId: accepted.requestId, thinkingLevel: 'max' },
        { type: 'chat.set', sessionId: 'stored-a', requestId: rejected.requestId, thinkingLevel: 'low' },
      ]);
      assert.notEqual(sets[0].requestId, sets[1].requestId);
      assert.equal(rejected.type, 'error');
      assert.equal(rejected.command, 'set_thinking_level');
      const wire = await page.evaluate(() => window.qaConfirmationWire);
      assert.deepEqual(wire.map(frame => ({
        type: frame.type, requestId: frame.requestId, command: frame.command,
      })), [
        { type: 'ack', requestId: sets[0].requestId, command: 'set_thinking' },
        { type: 'control.result', requestId: sets[0].requestId, command: 'set_thinking_level' },
        { type: 'ack', requestId: sets[1].requestId, command: 'set_thinking' },
        { type: 'error', requestId: sets[1].requestId, command: 'set_thinking_level' },
      ]);
      assert.equal(await thinking.inputValue(), 'max');
      await q.shot(`${scenario}-rollback.png`, { scenario, state: 'rejected-low-restores-confirmed-max' });
      passed = true;
    } finally {
      q.results.push({ scenario, pass: passed,
        sets: frames.slice(baseline).filter(frame => frame.type === 'chat.set'),
        wire: await page.evaluate(() => window.qaConfirmationWire) });
    }
  }

  for (const narrow of [false, true]) {
    const scenario = `thinking-follows-model-${narrow ? 'mobile' : 'desktop'}`;
    // Given a catalog where each model reports its own levels, sorted as the server sends them.
    await q.reset(narrow ? 390 : 1440, narrow ? 844 : 900, { reported: 'high', catalog: [
      { provider: 'provider-a', modelId: 'model-a', name: 'Model A', reasoning: true, thinkingLevels: ['high', 'low', 'medium'] },
      { provider: 'provider-b', modelId: 'model-b', name: 'Model B', reasoning: true, thinkingLevels: ['max', 'minimal', 'xhigh'] },
      { provider: 'provider-c', modelId: 'model-c', name: 'Model C', reasoning: false },
    ] });
    const select = async name => {
      await trigger.click();
      await page.evaluate(() => { window.qaControlPending = window.qaControl('set_model'); });
      await page.locator('.th-model-picker-popover [role="option"]', { hasText: name }).click();
      await page.evaluate(() => window.qaControlPending);
      await page.evaluate(name => window.qaSignal(() =>
        document.querySelector('.th-chat-composer-controls .th-model-picker-btn')?.textContent.includes(name)), name);
    };
    // Then the thinking control offers model A's levels in canonical order.
    assert.deepEqual(await offered(), ['off', 'low', 'medium', 'high']);
    assert.equal(await thinking.inputValue(), 'high');
    await q.shot(`${scenario}-model-a.png`, { scenario, state: 'model-a-levels' });
    // When model B is selected, the options follow it; high stays listed as the reported level.
    await select('Model B');
    assert.deepEqual(await offered(), ['off', 'minimal', 'xhigh', 'max', 'high']);
    await q.shot(`${scenario}-model-b.png`, { scenario, state: 'model-b-levels' });
    // When a non-reasoning model is selected, the thinking control is gone.
    await select('Model C');
    await page.evaluate(selector => window.qaSignal(() => !document.querySelector(selector)), thinkingSelector);
    assert.equal(await thinking.count(), 0);
    await q.shot(`${scenario}-model-c.png`, { scenario, state: 'non-reasoning-no-thinking' });
    q.results.push({ scenario, pass: true });
  }
}
