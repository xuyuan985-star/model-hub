() => {
  const {Flight, gate, coin, power, ring, hit, skills} = window.__tideTest;
  const seed = 1, dt = 1 / 180;
  const wall = gate(0, seed), hoop = ring(0, seed), gold = coin(0, seed), supply = power(0, seed);
  const piece = wall.pieces[0], edge = piece.cy + piece.h / 2;
  function check(ok, message) {
    if (!ok) throw new Error('Neon Tide auto skill — ' + message);
  }

  // Jump only to the start of a scenario. All movement, contact, scoring and
  // cooldowns after that point go through the real substepped flight clock.
  function scene(id, cruise, distance, x, y) {
    const f = new Flight(seed), events = [];
    f.equipSkin(id);
    f.launch(cruise);
    f.elapsed = 2;
    f.d = f.track = distance;
    f.x = x;
    f.y = y;
    for (const [key, at] of [['index', ring], ['coinIndex', coin], ['powerIndex', power],
                             ['obstacleIndex', gate]]) {
      while (at(f[key], seed).d < distance) f[key]++;
    }
    const emit = (name, value) => events.push({name, value, d:f.track, x:f.x, y:f.y});
    const step = () => f.tick(dt, {}, emit);
    const until = d => {
      for (let i = 0; i < 600 && !f.crashed && f.track < d; ++i) step();
      check(f.crashed || f.track >= d, 'flight stalled');
    };
    const count = name => events.filter(e => e.name === name).length;
    const cast = () => {
      const log = events.filter(e => e.name === 'autoSkill');
      const label = skills[id].name + (cruise ? ' (cruise)' : ' (manual)');
      check(log.length === 1 && log[0].value === id && f.skillId === id, label + ' should trigger exactly once');
      check(f.cooldown > 0 && f.cooldown <= skills[id].cooldown, label + ' cooldown');
      check(f.auto === cruise && f.assisted === cruise, label + ' changed flight mode');
      return log[0];
    };
    return {f, step, until, count, cast};
  }

  // Seed 1 has a horizontal first wall. A 0.55-unit clearance clips the
  // normal hull but clears the ice hull. Verify this against the game itself.
  const sweep = (y, scale) => hit(wall, {d:wall.d-8,x:wall.x,y,turn:0},
                                        {d:wall.d+8,x:wall.x,y,turn:0}, scale);
  const graze = edge + 0.55, solid = piece.cy;
  check(sweep(graze, 1) !== null && sweep(graze, 0.45) === null, 'grazing fixture');
  check(sweep(wall.y, 1) === null && sweep(solid, 0.45) !== null, 'wall fixtures');
  const menu = new Flight(seed);
  menu.equipSkin(1);
  menu.tick(1, {}, name => check(name !== 'autoSkill', 'skill fired in hangar'));
  check(menu.cooldown === 0, 'hangar consumed cooldown');

  for (const cruise of [false, true]) {
    for (const id of [0, 2, 4]) {
      const clear = scene(id, cruise, wall.d - 9, wall.x, wall.y);
      clear.until(wall.d + 4);
      check(!clear.f.crashed && !clear.count('autoSkill') && clear.count('dodge') === 1,
            'safe opening consumed skill ' + id);
    }
    for (const id of [0, 4]) {
      const s = scene(id, cruise, wall.d - 6, wall.x, solid);
      s.f.shield = true;
      s.until(wall.d - 4.5);
      check(!s.count('autoSkill'), 'cast before swept contact ' + id);
      s.until(wall.d - 3);
      const event = s.cast();
      if (id === 0) {
        check(event.x === wall.x && event.y === wall.y, 'teleport missed opening');
      } else {
        check(s.f.phasedIndex === 0 && s.f.active(4), 'shadow did not phase through first wall');
        s.f.skillTime = dt / 2; // expire mid-wall, without losing its phased index
      }
      s.until(wall.d + 4);
      s.cast();
      check(!s.f.crashed && s.f.shield && !s.f.blocks && s.count('dodge') === 1,
            'contact spent shield or lost dodge ' + id);
    }

    const ice = scene(2, cruise, wall.d - 7, wall.x, solid);
    ice.step();
    check(ice.cast().d < wall.d - 3.8 && ice.f.hullScale === 0.45, 'ice must predict danger');
    ice.until(wall.d + 4);
    check(ice.f.crashed && ice.count('crash') === 1, 'ice became invulnerable');

    const swarm = scene(1, cruise, gold.d - 4, 16, 5);
    swarm.until(gold.d + 0.1);
    check(swarm.cast().d < gold.d && swarm.f.coins === 1 &&
          swarm.f.active(1) && Math.abs(swarm.f.x - gold.x) > 3, 'swarm missed off-course coin');
    const magnet = scene(1, cruise, gold.d - 4, 16, 5);
    magnet.f.magnet = 3;
    magnet.until(gold.d + 0.1);
    check(!magnet.count('autoSkill') && magnet.f.coins === 1, 'magnet wasted swarm');
    const refill = scene(1, cruise, supply.d - 4, -16, 5);
    refill.f.magnet = 3;
    refill.until(supply.d + 0.1);
    check(refill.cast().d < supply.d && refill.f.powerCount === 1 &&
          refill.f.lastPower === supply.type && Math.abs(refill.f.x - supply.x) > 3,
          'swarm should collect a distant supply even with magnet');

    const blossom = scene(3, cruise, hoop.d - 4, 16, 5);
    blossom.until(hoop.d + 0.1);
    check(blossom.cast().d < hoop.d && Math.abs(blossom.f.x - hoop.x) > hoop.radius &&
          blossom.f.hit === 1 && blossom.f.streak === 1 && blossom.f.skillScore === 50 &&
          blossom.f.score === Math.floor(blossom.f.d / 10) + 70, 'off-course ring bonus');

    const dragon = scene(5, cruise, wall.d - 65, wall.x, wall.y);
    dragon.step();
    check(!dragon.count('autoSkill'), 'dragon fired too far from wall');
    dragon.until(wall.d + 4);
    check(dragon.cast().d < wall.d - 3.8 && dragon.count('dodge') === 1 &&
          dragon.f.skillScore === 125 && dragon.f.bonusCoins === 5 &&
          dragon.f.score === Math.floor(dragon.f.d / 10) + 5 * dragon.f.coins + 200,
          'dragon must fire before the wall and grant the dodge bonus');
  }

  const skim = scene(2, false, wall.d - 18, wall.x, graze);
  skim.until(wall.d + 4);
  check(skim.cast().d < wall.d - 3.8 && !skim.f.crashed && skim.count('dodge') === 1,
        'reduced hull did not clear a grazing path');
  const blocked = scene(0, false, wall.d - 5, wall.x, solid);
  blocked.f.cooldown = 1;
  blocked.until(wall.d + 4);
  check(blocked.f.crashed && !blocked.count('autoSkill'), 'cooldown granted free escape');

  const swap = scene(1, false, gold.d - 4, 16, 5);
  swap.step();
  swap.cast();
  const cooldown = swap.f.cooldown;
  swap.f.equipSkin(3);
  check(swap.f.skin === 3 && swap.f.cooldown === cooldown && !swap.f.skillTime && !swap.f.pullTime,
        'equipping another skin must stop the effect and keep cooldown');
  swap.until(hoop.d + 0.1);
  check(swap.count('autoSkill') === 1 && swap.count('miss') === 1 &&
        !swap.f.coins && swap.f.cooldown < cooldown, 'skin swap bypassed cooldown or kept the old effect');
  return true;
}
