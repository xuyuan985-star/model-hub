// Embedded inside the mobile game closure by auto_skills.py. Use the flight
// clock, course generators and swept hull test already used by Flight.tick.
function tideCast(flight, emit) {
  if (!flight.castSkill()) return false;
  emit("autoSkill", flight.skillId);
  return true;
}

function tideApproach(flight, gate, emit) {
  if (flight.cooldown > 0 || flight.skillTime > 0 || flight.speed <= 0) return;
  const {skin, speed, track, seed} = flight;
  switch (skin) {
    case 1: { // Swarm: don't waste the pull while a magnet covers the coins.
      const supply = Ys(flight.powerIndex, seed);
      if (supply.d - track <= speed * 0.5 ||
          (!flight.magnet && Sa(flight.coinIndex, seed).d - track <= speed * 0.4 &&
           Sa(flight.coinIndex + 2, seed).d - track <= speed * 1.3)) {
        tideCast(flight, emit);
      }
      break;
    }
    case 2: { // Ice: predict a near miss with a small safety margin. The
              // actual collision check still uses the real reduced hull.
      if (gate.d - track > speed * 0.42 + Hl(1)) return;
      const end = gate.d + Hl(1.1);
      const lead = Math.min(0.2, (end - track) / speed);
      if (lead <= 0) return;
      const projected = {
        d: end, turn: flight.turn,
        x: flight.x + flight.vx * lead, y: flight.y + flight.vy * lead
      };
      if (hu(gate, flight, projected, 1.1) !== null) tideCast(flight, emit);
      break;
    }
    case 3:
      if (Wt(flight.index, seed).d - track <= speed * 0.45) tideCast(flight, emit);
      break;
    case 5:
      if (gate.d - track <= speed * 0.55) tideCast(flight, emit);
      break;
  }
}

// Called before the original shield/crash branch, only on a swept contact.
// A hit fraction of zero is a real hit. Shadow uses the game's phasedIndex
// so the same wall stays passable even when the effect ends mid-crossing.
function tideContact(flight, gate, start, hit, emit) {
  if (flight.cooldown > 0 || flight.skillTime > 0) return hit;
  switch (flight.skin) {
    case 0:
      if (tideCast(flight, emit)) return null;
      break;
    case 2:
      // A late turn or a high-speed step may skip the warning window.
      if (tideCast(flight, emit)) return hu(gate, start, flight, flight.hullScale);
      break;
    case 4:
      tideCast(flight, emit);
      break;
  }
  return hit;
}

function tideShowCast() {
  const skill = Kt[Z.skillId];
  if (skill.id === 0) {
    // Rebase a held finger after teleporting, so the next move doesn't
    // pull the ship straight back into the obstacle.
    if (vt) {
      vt.sx = Z.x;
      vt.sy = Z.y;
      vt.x = vt.lastX ?? vt.x;
      vt.y = vt.lastY ?? vt.y;
    }
    es.point = null;
  }
  Mt.cue("skill" + skill.id);
  ts(skill.name + " · 自动触发", skill.color);
  bo = 0;
  hf();
  sd();
}

// Keep the original HUD update entry point. The indicator is read-only.
function hf() {
  const panel = ye("skillButton");
  const skill = Kt[Z.skin];
  if (panel.dataset.skill !== String(skill.id)) {
    panel.dataset.skill = skill.id;
    panel.style.setProperty("--skill", skill.color);
    ye("skillGlyph").setAttribute("d", skill.icon);
    tt("skillName", skill.name);
    panel.title = skill.name + " · 自动触发 · " + skill.desc + " · 冷却 " + skill.cooldown + " 秒";
  }
  const state = Z.skillTime ? "active" : Z.cooldown ? "cooling" : "ready";
  if (panel.dataset.state !== state) {
    panel.dataset.state = state;
    panel.setAttribute("aria-label", panel.title + " · " +
      (Z.skillTime ? "生效中" : Z.cooldown ? "冷却中" : "待命"));
  }
  const progress = Z.skillTime ? Z.skillTime / skill.duration :
    Z.cooldown ? 1 - Z.cooldown / Kt[Z.skillId].cooldown : 1;
  const arc = Math.round(100 * Math.max(0, Math.min(1, progress)));
  if (panel._arc !== arc) {
    panel._arc = arc;
    ye("skillArc").setAttribute("stroke-dasharray", arc + " 100");
  }
  tt("skillStatus", Z.skillTime ? "生效 " + (Math.ceil(Z.skillTime * 10) / 10).toFixed(1) + "s" :
    Z.cooldown ? "冷却 " + Math.ceil(Z.cooldown) + "s" : "自动待命");
}
