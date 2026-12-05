import { test, expect } from '@playwright/test';
import { feed, fixture, valid } from './dashboard-fixtures';
import { staticWarehouse } from '../src/scene/warehouseProfile.generated';

const state = (id: string) => ({ robot_id: id, session_id: `session-${id}`, revision: 0, soc_percent: 72.5,
  energy_wh: 72.5, capacity_wh: 100, mode: 'NORMAL' as const, discharge_minutes: 0, charge_minutes: 0,
  idle_power_w: 2, charge_power_w: 20, consumption_wh_per_meter: .2 });
const robot = (id: string, available = true) => ({ robot_id: id, namespace: `/fleet/${id}`, available,
  ...(available ? { state: state(id) } : { error: 'BatteryState telemetry stale or unavailable' }) });

test('demo robot detail applies a percentage without a password', async ({ page }) => {
  await feed(page, socket => {
    let sequence = fixture.sequence;
    const fleet = { ...fixture, robots: ['robot_alpha', 'robot_beta', 'robot_gamma']
      .map(robot_id => ({ ...valid, robot_id })) };
    socket.send(JSON.stringify(fleet));
    const timer = setInterval(() => socket.send(JSON.stringify({ ...fleet, sequence: ++sequence })), 200);
    socket.onClose(() => clearInterval(timer));
  });
  await page.route('**/api/task-catalog', route => route.fulfill({ json: {
    layout: { ...staticWarehouse.layout, robot_chassis_scale: 1.5 }, enabled: false, demo_battery_soc: true,
    profile_digest: staticWarehouse.profile_digest, backend_session_id: fixture.backend_session_id,
    source_session_id: fixture.source_session_id,
  } }));
  await page.route('**/api/warehouse-layout', route => route.fulfill({ json: {
    ...staticWarehouse, backend_session_id: fixture.backend_session_id, source_session_id: fixture.source_session_id,
  } }));
  await page.route('**/api/robots/*/speed', route => route.fulfill({ json: {
    robot_id: new URL(route.request().url()).pathname.split('/')[3], source_session_id: fixture.source_session_id,
    speed_m_s: 0.30, min_speed_m_s: 0.15, max_speed_m_s: 0.50,
  } }));
  const writes: Array<{ robot: string; soc: number }> = [];
  await page.route('**/api/robots/*/sim/soc', async route => {
    const request = route.request();
    const id = new URL(request.url()).pathname.split('/')[3];
    const sample = { robot_id: id, source_session_id: fixture.source_session_id,
      battery_session_id: `session-${id}`, soc_percent: id === 'robot_gamma' ? 95 : 72.5,
      low_soc_percent: 25, charge_reserve_soc_percent: 18 };
    expect(request.headers().authorization).toBeUndefined();
    if (request.method() === 'GET') {
      await route.fulfill({ json: sample });
      return;
    }
    const payload = request.postDataJSON();
    expect(payload).toMatchObject({
      source_session_id: fixture.source_session_id, battery_session_id: `session-${id}`,
    });
    writes.push({ robot: id, soc: payload.soc_percent });
    await route.fulfill({ json: { ...sample, soc_percent: payload.soc_percent, applied_soc_percent: payload.soc_percent } });
  });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Robotlar' }).click();
  const robots = page.getByRole('region', { name: 'Robotlar', exact: true });
  await robots.getByRole('button', { name: 'Robot seç: robot_alpha' }).click();
  const panel = page.getByRole('region', { name: 'Demo şarj ayarı' });
  await expect(panel.locator('input[type="password"]')).toHaveCount(0);
  const percentage = panel.getByRole('spinbutton', { name: 'Şarj yüzdesi' });
  await percentage.fill('18');
  await expect(panel.getByRole('status')).toContainText('%18 rezerv ve güvenlik payı');
  await panel.getByRole('button', { name: 'Düşük şarjı seç · %24' }).click();
  await expect(percentage).toHaveValue('24');
  await panel.getByRole('button', { name: 'Seçili robota uygula' }).click();
  await expect(panel.getByRole('status')).toContainText('Simülatöre uygulandı · %24');
  await expect(robots.getByRole('region', { name: 'Sürüş hız sınırı' })).toContainText('0,3 m/s');
  for (const robotId of ['robot_beta', 'robot_gamma']) {
    // Dispatch the scene marker event without requiring a live TF stream in this fixture.
    await page.locator(`button.scene-marker[data-robot-id="${robotId}"]`).dispatchEvent('click');
    await expect(robots.getByRole('article', { name: robotId })).toBeVisible();
    await expect(panel).toHaveCount(1);
    await expect(panel.getByRole('status')).toHaveCount(0);
  }
  await expect(percentage).toHaveValue('95');
  await percentage.fill('31');
  await panel.getByRole('button', { name: 'Seçili robota uygula' }).click();
  await expect(panel.getByRole('status')).toContainText('Simülatöre uygulandı · %31');
  expect(writes).toEqual([{ robot: 'robot_alpha', soc: 24 }, { robot: 'robot_gamma', soc: 31 }]);
});

test('third config robot, explicit bulk consent, distinct telemetry and partial outcome', async ({ page }) => {
  const ids = ['robot_alpha', 'robot_beta', 'synthetic_third'];
  await feed(page, socket => {
    let sequence = 1;
    const timer = setInterval(() => socket.send(JSON.stringify({ ...fixture, sequence: ++sequence,
      robots: ids.map(robot_id => ({ ...valid, robot_id })) })), 200);
    socket.onClose(() => clearInterval(timer));
  });
  await page.route('**/api/sim/batteries', async route => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { enabled: true, robots: [robot(ids[0]), robot(ids[1], false), robot(ids[2])] } });
    } else {
      const payload = route.request().postDataJSON();
      expect(payload.confirm_bulk_soc).toBe(true);
      expect(Object.keys(payload.sessions)).toHaveLength(3);
      await route.fulfill({ json: { atomic: false, all_verified: false, results: [
        { robot_id: ids[0], outcome: 'VERIFIED', readback: { ...state(ids[0]), soc_percent: 25 } },
        { robot_id: ids[1], outcome: 'REJECTED', error: 'Service disconnected' },
        { robot_id: ids[2], outcome: 'VERIFIED', readback: { ...state(ids[2]), soc_percent: 25 } },
      ] } });
    }
  });
  await page.goto('/#stations');
  const panel = page.locator('.battery-simulation');
  await panel.getByLabel('Simülasyon erişim anahtarı').fill('test-secret-only');
  await expect(panel.getByLabel('Batarya robotu').locator('option')).toHaveCount(3);
  await panel.getByLabel('Batarya robotu').selectOption('synthetic_third');
  await panel.getByLabel('SoC değişikliğini dahil et').check();
  await panel.getByRole('button', { name: '%25', exact: true }).click();
  await panel.getByLabel('Güvenli test ortamında çalıştığımı onaylıyorum.').check();
  const all = panel.getByRole('button', { name: 'Tüm robotlara uygula' });
  await expect(all).toBeDisabled();
  await panel.getByLabel('Tüm robotların SoC değerini değiştirmeyi açıkça onaylıyorum.').check();
  await all.click();
  await expect(panel.getByRole('status')).toContainText('synthetic_third: doğrulandı');
  await expect(panel.getByRole('status')).toContainText('robot_beta: reddedildi');
  await expect(panel.getByText(/Gerçek BatteryState telemetrisi/)).toContainText('72.50%');
  // Selecting the unavailable robot must disable its individual action.
  await panel.getByLabel('Batarya robotu').selectOption('robot_beta');
  await expect(panel.getByRole('button', { name: 'Seçili robota uygula' })).toBeDisabled();
  await page.screenshot({ path: process.env.C5_BATTERY_SCREENSHOT ?? '/tmp/c5-battery-panel.png', fullPage: true });
});
