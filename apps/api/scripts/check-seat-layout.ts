// sanity checks for the seat layout generator (run: pnpm --filter api check:layout)
import assert from 'node:assert/strict';
import { buildSeatPlan, planExtension, planShrink, rowLabel, rowIndexOf } from '../src/services/seatLayout.service';
import { VENUE_TEMPLATES } from '../src/services/venueTemplates.service';

const key = (s: { section: string; row: string; number: number }) => `${s.section}|${s.row}|${s.number}`;
const types = Object.keys(VENUE_TEMPLATES) as Array<keyof typeof VENUE_TEMPLATES>;

assert.equal(rowLabel(0), 'A');
assert.equal(rowLabel(25), 'Z');
assert.equal(rowLabel(26), 'AA');
for (const i of [0, 1, 25, 26, 51, 52, 700]) assert.equal(rowIndexOf(rowLabel(i)), i);

// 1. Check that the generated seat count matches capacity and every seat has a unique ID.
for (const type of types) {
  for (const total of [1, 2, 5, 10, 50, 74, 120, 333, 1000, 2000]) {
    const plan = buildSeatPlan({ venueType: type, totalSeats: total });
    assert.equal(plan.seats.length, total, `${type} ${total}`);
    assert.equal(new Set(plan.seats.map(key)).size, total, `unique ${type} ${total}`);
    assert.equal(plan.layout.capacity, total);
    const pos = new Set(plan.seats.map((s) => `${s.x},${s.y}`));
    assert.equal(pos.size, total, `overlap ${type} ${total}`);
  }
}

// 2. Check that the requested row size, tier split, and centered partial-row symmetry are respected.
const custom = buildSeatPlan({ venueType: 'ARENA', totalSeats: 100, seatsPerRow: 20, vipSeats: 20, premiumSeats: 30 });
assert.equal(custom.seats.filter((s) => s.tier === 'VIP').length, 20);
assert.equal(custom.seats.filter((s) => s.tier === 'PREMIUM').length, 30);
assert.equal(custom.seats.filter((s) => s.tier === 'STANDARD').length, 50);
assert.ok(Math.max(...custom.seats.map((s) => s.number)) <= 20);

const cinema = buildSeatPlan({ venueType: 'THEATER_DOLBY', totalSeats: 180 });
assert.equal(cinema.seatsPerRow, 18); // 9 seats on both sides of the aisle
const vipRow = cinema.seats.filter((s) => s.row === 'A');
const avgVipX = vipRow.reduce((sum, s) => sum + s.x, 0) / vipRow.length;
assert.ok(Math.abs(avgVipX - cinema.layout.config.cx) <= 48, 'partial VIP row is centered across the aisle');

// 3. Check that invalid input is rejected.
assert.throws(() => buildSeatPlan({ venueType: 'OTHERS', totalSeats: 0 }));
assert.throws(() => buildSeatPlan({ venueType: 'OTHERS', totalSeats: 2001 }));
assert.throws(() => buildSeatPlan({ venueType: 'OTHERS', totalSeats: 10, vipSeats: 8, premiumSeats: 8 }));

// 4. Check that adding seats leaves existing seats in place and avoids collisions.
for (const [from, to] of [[50, 120], [50, 51], [7, 100], [120, 121], [1, 30]] as const) {
  const plan = buildSeatPlan({ venueType: 'THEATER_DOLBY', totalSeats: from });
  const existing = plan.seats.map((s, i) => ({ id: String(i), ...s }));
  const added = planExtension(existing, plan.layout, to - from);
  assert.equal(added.length, to - from);
  const all = [...existing, ...added];
  assert.equal(new Set(all.map(key)).size, to, `extend ${from}->${to}`);
  assert.equal(new Set(all.map((s) => `${s.x},${s.y}`)).size, to, `extend overlap ${from}->${to}`);
}

// 5. Check that shrinking removes seats from the back without removing protected seats.
{
  const plan = buildSeatPlan({ venueType: 'OTHERS', totalSeats: 60 });
  const seats = plan.seats.map((s, i) => ({ id: String(i), ...s, protected: false }));
  const lastIdx = seats.length - 1;
  seats[lastIdx]!.protected = true; // pretend the very last seat is sold
  const ids = planShrink(seats, 10);
  assert.equal(ids.length, 10);
  assert.ok(!ids.includes(String(lastIdx)));
  const many = seats.map((s, i) => ({ ...s, protected: i < 55 }));
  assert.throws(() => planShrink(many, 10), /can't go below 55/);
}

console.log('seat layout checks passed');
