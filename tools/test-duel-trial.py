"""Smoke test for the one-round duel trial (rush attack vs shield-first & backout). No external services."""
from pathlib import Path
import runpy

offline = runpy.run_path(str(Path(__file__).with_name("test-offline.py")))


def run_trial(page, width, height, reduced):
    page.set_viewport_size({'width': width, 'height': height})
    page.emulate_media(reduced_motion='reduce' if reduced else 'no-preference')
    tap = page.tap
    tap('[data-tab=game]')
    tap('[data-launch=duel]')

    # Seed a formal in-progress duel save to verify the trial never touches formal saves or stats.
    tap('[data-dl=start]')
    tap('[data-dl=begin]')
    tap('[data-dl=keep]')
    saved_before = page.evaluate('Native.readFile("duel.json")')
    rewards_before = page.evaluate('Native.readFile("app-rewards.json")')
    stats_before = page.evaluate('JSON.stringify(Duel.stats())')
    assert saved_before

    # Back out to entry menu and check the reversible trial entry button.
    tap('[data-dl=back]')
    assert page.locator('[data-dl=trial]').is_visible()
    assert page.locator('[data-dl=resume]').is_visible()

    # Enter trial and immediately back out once to verify reversibility.
    tap('[data-dl=trial]')
    page.wait_for_selector('.dl-threat')
    tap('[data-dl=back]')
    assert page.locator('[data-dl=resume]').is_visible()

    # Re-enter trial from the game entry and verify initial state + visible threat.
    tap('[data-dl=trial]')
    if not reduced:
        page.wait_for_timeout(800)
    assert '下步打4' in page.inner_text('.dl-opp .dl-ch.on .dl-badges')
    assert '4 伤' in page.inner_text('.dl-advice')
    assert page.is_enabled('[data-t=skill]')
    assert page.get_attribute('[data-k=sk-shell]', 'data-ready') == 'true'
    assert page.evaluate("""() => {
      const layer = document.querySelector('.duel');
      return layer.scrollWidth <= layer.clientWidth && layer.scrollHeight <= layer.clientHeight + 1;
    }""")

    # Branch 1: Spend 6 dice to rush attack (sk-shell x 2), then absorb burst unshielded.
    tap('[data-k=sk-shell]')
    tap('[data-dl=play]')
    assert page.evaluate('Duel.state().sides[1].chars[0].hp === 3 && Duel.state().sides[0].dice.length === 3')
    assert page.is_disabled('[data-t=skill]')
    tap('[data-k=sk-shell]')
    tap('[data-dl=play]')
    assert page.evaluate('Duel.state().sides[1].chars[0].hp === 1 && Duel.state().sides[0].dice.length === 0')
    tap('[data-dl=end]')
    page.wait_for_function('Duel.state().pending[0] && Duel.state().sides[0].chars[0].dead')
    tap('.dl-me [data-dl=switch][data-i="1"]')
    page.wait_for_selector('.dl-result')
    rush_title = page.inner_text('.dl-result > b')
    rush_text = page.inner_text('.dl-result')
    assert rush_title == '抢攻换血', rush_text
    assert '仅剩 1 血' in rush_text and 'GPT' in rush_text
    assert '胜利' not in rush_text and '落败' not in rush_text

    # Retry the other option from the exact same starting state.
    tap('.dl-result [data-dl=trial]')
    if not reduced:
        page.wait_for_timeout(800)
    assert page.evaluate("""() => {
      const s = Duel.state();
      return s.trial && s.round === 1 && s.sides[0].dice.length === 6 &&
        s.sides[0].chars[0].hp === 4 && s.sides[0].chars[0].shield === 0 &&
        s.sides[1].chars[0].hp === 5 && s.sides[1].chars[0].energy === 3;
    }""")

    # Branch 2: Put up shield first via Llama skill (4 dice -> +1 shield), survive 4-dmg burst at 1 HP.
    tap('[data-t=skill]')
    if not reduced:
        page.wait_for_function("document.querySelector('.dl-me .dl-ch.on .dl-hpn').textContent === '1'")
    else:
        page.wait_for_function('Duel.state().turn === 0 && Duel.state().sides[1].spent > 0')
    assert page.evaluate("""() => {
      const s = Duel.state(), llama = s.sides[0].chars[0], grok = s.sides[1].chars[0];
      return !llama.dead && llama.hp === 1 && llama.shield === 0 && grok.hp === 3 && s.sides[0].dice.length === 2;
    }""")
    tap('[data-dl=end]')
    page.wait_for_selector('.dl-result')
    shield_title = page.inner_text('.dl-result > b')
    shield_text = page.inner_text('.dl-result')
    assert shield_title == '护盾稳守', shield_text
    assert '剩余 1 血存活' in shield_text and '仍留 3 血' in shield_text
    assert '胜利' not in shield_text and '落败' not in shield_text

    # Return to entry menu and confirm formal save, stats, and rewards are untouched.
    tap('.dl-result [data-dl=menu]')
    assert page.locator('[data-dl=resume]').is_visible()
    assert page.evaluate('Native.readFile("duel.json")') == saved_before
    assert page.evaluate('Native.readFile("app-rewards.json")') == rewards_before
    assert page.evaluate('JSON.stringify(Duel.stats())') == stats_before
    print('Trial smoke OK', width, height, reduced, '| Rush:', rush_title, '| Shield:', shield_title)
    print('  Rush result:', rush_text.replace('\n', ' / '))
    print('  Shield result:', shield_text.replace('\n', ' / '))


if __name__ == '__main__':
    with offline['sync_playwright']() as pl:
        browser = pl.chromium.launch(headless=True)
        for opts in [(844, 390, False), (390, 844, True)]:
            page = browser.new_page(is_mobile=True, has_touch=True)
            errors = []
            page.on('pageerror', lambda exc: errors.append(str(exc)))
            page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
            page.route('**/*', offline['local_only'])
            page.add_init_script(offline['SHIM'])
            page.goto('https://app.test/web/index.html', wait_until='networkidle')
            page.set_default_timeout(5000)
            try:
                run_trial(page, *opts)
            finally:
                page.close()
                assert not errors, errors
        browser.close()
