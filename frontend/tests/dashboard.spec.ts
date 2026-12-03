import { expect, test, type Page, type Route, type WebSocketRoute } from "@playwright/test";
import { PerspectiveCamera, Vector3 } from "three";
import { blendPose, toScene } from "../src/scene/coordinates";
import { frameWarehouse } from "../src/scene/framing";
import { simTime, telemetryAge } from "../src/presentation";

import { backend, producer, restarted, pose, valid, invalid, fixture, feed, telemetry } from "./dashboard-fixtures";
import { taskPad } from "../src/scene/taskPad";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/warehouse-layout", route => route.fulfill({ json: { layout: null } }));
});

async function trace(page: Page) {
  await page.addInitScript(() => {
    for (const name of ["frame", "routes", "storage", "warehouse-bounds", "decor-bounds"]) {
      window.addEventListener("fleet-visualizer:" + name, (event) => {
        const detail = (event as CustomEvent).detail;
        Reflect.set(window, "scene_" + name, detail);
        if (name === "routes") {
          if (detail.plan_vertices?.length) Reflect.set(window, "plan_" + detail.robot_id, detail.plan_vertices);
          if (detail.trail) Reflect.set(window, "trail_" + detail.robot_id, detail.trail);
        }
      });
    }
  });
}

async function openPage(page: Page, name: string) {
  await page.locator(".page-menu summary").first().click();
  await page.getByRole("link", { name }).click();
}

async function openRobot(page: Page, id: string = valid.robot_id) {
  const tile = page.getByRole("button", { name: `Robot seç: ${id}`, exact: true });
  if (await tile.getAttribute("aria-pressed") !== "true") await tile.click();
  await expect(page.locator(".robot-details").getByRole("heading", { name: id })).toBeVisible();
}

async function warehouseReady(page: Page) {
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "scene_frame")?.warehouse)).toBe("grid");
}

test("lists robots, selects by 3D scene and keyboard, and masks invalid battery", async ({ page }) => {
  await trace(page);
  await feed(page, (socket) => {
    socket.send(JSON.stringify(fixture));
    const tf = telemetry(socket);
    tf.connect();
    tf.poses();
  });
  await page.goto("/?trace=1");
  const details = page.locator(".robot-details");
  await expect(page.getByRole("button", { name: /^Robot seç:/ })).toHaveCount(2);
  await expect(details).toHaveCount(0);
  await openRobot(page);
  await expect(details.getByRole("meter")).toHaveAttribute("aria-valuenow", "72.5");
  const beta = page.getByRole("button", { name: "Robot seç: robot_beta" });
  await beta.focus();
  await page.keyboard.press("Enter");
  await expect(details.getByRole("heading", { name: "robot_beta" })).toBeVisible();
  await expect(beta).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('.scene-label[data-robot-id="robot_beta"]')).toHaveClass(/selected/);
  await expect(details.getByRole("meter")).toHaveCount(0);
  await expect(details.getByText("Kullanılamıyor").first()).toBeVisible();
  await expect(details.getByText("task_test")).toBeVisible();
  const canvas = page.locator(".scene-viewport canvas");
  const root = () => page.evaluate(() => Reflect.get(window, "scene_frame")?.robots.find(
    (entry: { robot_id: string }) => entry.robot_id === "robot_alpha"));
  await expect.poll(async () => (await root())?.visible).toBe(true);
  await warehouseReady(page);
  const anchor = await root();
  expect(anchor.pose).toEqual([-2, 0, -1]);
  expect(anchor.yaw).toBeCloseTo(Math.PI / 2);
  const bounds = (await canvas.boundingBox())!;
  await page.mouse.click(bounds.x + bounds.width * anchor.screen[0], bounds.y + bounds.height * anchor.screen[1]);
  await expect(details.getByRole("heading", { name: "robot_alpha" })).toBeVisible();
  await expect(beta).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator('.scene-label[data-robot-id="robot_alpha"]')).toHaveClass(/selected/);
  await openPage(page, "Görevler");
  await expect(page.getByRole("rowheader", { name: "task_test" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Atandı" })).toBeVisible();
  await openPage(page, "İstasyonlar / Şarj");
  await expect(page.getByRole("rowheader", { name: "dock_test" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "İşgal altında" })).toBeVisible();
});

test("displays loading, empty and protocol error states", async ({ page }) => {
  let socket: WebSocketRoute | undefined;
  await feed(page, (route) => { socket = route; });
  await page.goto("/");
  await expect(page.getByText("Bağlanıyor", { exact: true })).toBeVisible();
  await expect.poll(() => !!socket).toBe(true);
  socket!.send(JSON.stringify({ ...fixture, robots: [], tasks: [], stations: [] }));
  await expect(page.getByText("Robot kaydı yok")).toBeVisible();
  socket!.send('{"schema_version":2}');
  await expect(page.getByRole("alert")).toContainText("Filo akışı doğrulanamadı");
});

test("rejects older snapshots and resynchronizes after a disconnected socket", async ({ page }) => {
  const sockets: WebSocketRoute[] = [];
  await feed(page, (socket) => { sockets.push(socket); });
  await page.goto("/");
  await expect.poll(() => sockets.length).toBeGreaterThan(0);
  sockets.at(-1)!.send(JSON.stringify(fixture));
  await expect(page.getByText("Bağlı", { exact: true })).toBeVisible();
  await openRobot(page);
  const details = page.locator(".robot-details");
  const inactive = { ...valid, state: "ERROR", battery_reliability: "STALE", battery_soc_percent: null };
  sockets.at(-1)!.send(JSON.stringify({ ...fixture, sequence: 7, robots: [inactive] }));
  await expect(details.getByRole("meter")).toHaveAttribute("aria-valuenow", "72.5");
  const priorSockets = sockets.length;
  sockets.at(-1)!.close();
  await expect(page.getByText("Bağlanıyor", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(details.getByText("Bayat veri", { exact: true })).toBeVisible();
  await expect(details.getByRole("meter")).toHaveCount(0);
  await expect.poll(() => sockets.length).toBeGreaterThan(priorSockets);
  sockets.at(-1)!.send(JSON.stringify({ ...fixture, sequence: 7 }));
  await expect(details.getByRole("meter")).toHaveCount(0);
  sockets.at(-1)!.send(JSON.stringify({ ...fixture, backend_session_id: restarted, sequence: 1,
    robots: [{ ...valid, pose_reliability: "STALE", telemetry: "STALE", battery_reliability: "STALE" }] }));
  await expect(page.getByText("Bağlı", { exact: true })).toBeVisible();
  await expect(details.getByText("Bayat veri", { exact: true })).toBeVisible();
  await expect(details.getByRole("meter")).toHaveCount(0);
});

test("hides short outages, retries transient failures, and refreshes the task catalog once per connection", async ({ page }) => {
  const sockets: WebSocketRoute[] = [];
  let catalogRequests = 0;
  const layout = {
    frame_id: "map", grid_m: 1,
    bounds: { x_min: 0, y_min: 0, x_max: 10, y_max: 10 },
    wall_thickness_m: 0.1, wall_height_m: 2,
    door: { side: "south", center: 5, width: 2 },
    walls: [], racks: [], aisles: [], zones: [],
    transfer_points: [
      { id: "pickup", kind: "pickup", pose: { x: 1, y: 1, yaw: 0 } },
      { id: "dropoff", kind: "dropoff", pose: { x: 2, y: 2, yaw: 0 } },
    ],
  };
  await page.route("**/api/task-catalog", async route => {
    catalogRequests += 1;
    await route.fulfill({ json: { layout, enabled: true, profile_digest: "a".repeat(64),
      backend_session_id: backend, source_session_id: producer } });
  });
  await feed(page, socket => { sockets.push(socket); });
  await page.goto("/");
  await expect.poll(() => sockets.length).toBeGreaterThan(0);
  await page.waitForTimeout(100);
  const initialSocket = sockets.at(-1)!;
  initialSocket.send(JSON.stringify(fixture));
  await expect(page.getByText("Bağlı", { exact: true })).toBeVisible();
  await openPage(page, "Görevler");
  await expect(page.getByText("Bağlı", { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Alım noktası" })).toBeVisible();
  await expect.poll(() => catalogRequests).toBe(1);
  await page.waitForTimeout(700);
  expect(catalogRequests).toBe(1);

  await page.getByLabel("Alım noktası").selectOption("pickup");
  await page.getByLabel("Teslim noktası").selectOption("dropoff");
  await expect(page.getByRole("button", { name: "Görevi gönder" })).toBeEnabled();
  const priorSockets = sockets.length;
  initialSocket.close();
  await expect(page.getByText("Bağlanıyor", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Görev oluştur" })).toHaveCount(0);

  await expect.poll(() => sockets.length).toBeGreaterThan(priorSockets);
  const secondFailureBaseline = sockets.length;
  sockets.at(-1)!.close();
  await expect.poll(() => sockets.length).toBeGreaterThan(secondFailureBaseline);
  await page.waitForTimeout(100);
  sockets.at(-1)!.send(JSON.stringify({ ...fixture, sequence: fixture.sequence + 1 }));
  await expect(page.getByText("Bağlı", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByLabel("Alım noktası")).toBeEnabled();
  await expect.poll(() => catalogRequests).toBe(2);
  await page.waitForTimeout(700);
  expect(catalogRequests).toBe(2);
});

test("waits through a delayed task API response and prevents a second submission", async ({ page }) => {
  test.setTimeout(25000);
  const sockets: WebSocketRoute[] = [];
  const layout = {
    frame_id: "map", grid_m: 1,
    bounds: { x_min: 0, y_min: 0, x_max: 10, y_max: 10 },
    wall_thickness_m: 0.1, wall_height_m: 2,
    door: { side: "south", center: 5, width: 2 },
    walls: [], racks: [], aisles: [], zones: [],
    transfer_points: [
      { id: "pickup", kind: "pickup", pose: { x: 1, y: 1, yaw: 0 } },
      { id: "dropoff", kind: "dropoff", pose: { x: 2, y: 2, yaw: 0 } },
    ],
  };
  await page.route("**/api/task-catalog", route => route.fulfill({ json: {
    layout, enabled: true, profile_digest: "b".repeat(64), backend_session_id: backend, source_session_id: producer,
  } }));
  let taskRequest: Route | undefined;
  await page.route("**/api/tasks", route => { taskRequest = route; });
  await feed(page, socket => { sockets.push(socket); });
  await page.goto("/");
  await expect.poll(() => sockets.length).toBeGreaterThan(0);
  await page.waitForTimeout(100);
  const liveSocket = sockets.at(-1)!;
  liveSocket.send(JSON.stringify(fixture));
  let sequence = fixture.sequence;
  const refresh = setInterval(() => liveSocket.send(JSON.stringify({ ...fixture, sequence: ++sequence })), 500);
  try {
  await expect(page.getByText("Bağlı", { exact: true })).toBeVisible();
  await openPage(page, "Görevler");
  await page.getByLabel("Alım noktası").selectOption("pickup");
  await page.getByLabel("Teslim noktası").selectOption("dropoff");
  const submit = page.getByRole("button", { name: "Görevi gönder" });
  await submit.click();
  await expect.poll(() => !!taskRequest).toBe(true);
  await expect(submit).toBeDisabled();
  await page.waitForTimeout(5200);
  await expect(page.getByText("Yeniden bağlanıyor…", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(submit).toBeDisabled();
  await taskRequest!.fulfill({ json: { task_id: "task_delayed", outcome: "APPLIED" } });
  await expect(page.getByText("Fleet Manager kabul etti · task_delayed", { exact: true })).toBeVisible();
  await expect(submit).toBeEnabled();
  } finally {
    clearInterval(refresh);
  }
});

test("shows a small reconnecting state after five seconds and a real error after fifteen, then resynchronizes", async ({ page }) => {
  test.setTimeout(40000);
  const sockets: WebSocketRoute[] = [];
  await feed(page, socket => { sockets.push(socket); });
  await page.goto("/");
  await expect.poll(() => sockets.length).toBeGreaterThan(0);
  await page.waitForTimeout(100);
  const initialSocket = sockets.at(-1)!;
  initialSocket.send(JSON.stringify(fixture));
  await expect(page.getByText("Bağlı", { exact: true })).toBeVisible();
  initialSocket.close();

  await expect(page.getByText("Yeniden bağlanıyor", { exact: true })).toBeVisible({ timeout: 9000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("15 saniyeden uzun", { timeout: 15000 });

  const previous = sockets.length;
  await expect.poll(() => sockets.length).toBeGreaterThan(previous);
  sockets.at(-1)!.send(JSON.stringify({ ...fixture, sequence: fixture.sequence + 1 }));
  await expect(page.getByText("Bağlı", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("fits, follows, orbits, pans, zooms and displays at mobile widths", async ({ page }) => {
  await trace(page);
  let timer: ReturnType<typeof setInterval> | undefined;
  await feed(page, (socket) => {
    socket.send(JSON.stringify(fixture));
    const tf = telemetry(socket);
    tf.connect();
    tf.poses();
    let sequence = fixture.sequence;
    timer = setInterval(() => {
      tf.poses();
      socket.send(JSON.stringify({ ...fixture, sequence: ++sequence }));
    }, 200);
  });
  try {
    await page.goto("/?trace=1");
    const frame = () => page.evaluate(() => Reflect.get(window, "scene_frame"));
    await expect.poll(async () => (await frame())?.robots.filter((entry: { visible: boolean }) => entry.visible).length).toBe(2);
    const viewport = page.locator(".scene-viewport");
    const bounds = (await viewport.boundingBox())!;
    const camera = (await frame()).camera;
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.wheel(0, -150);
    await expect.poll(async () => (await frame()).camera).not.toEqual(camera);
    const target = (await frame()).target;
    await page.mouse.down({ button: "right" });
    await page.mouse.move(bounds.x + bounds.width / 2 + 50, bounds.y + bounds.height / 2 + 30, { steps: 6 });
    await page.mouse.up({ button: "right" });
    await expect.poll(async () => (await frame()).target).not.toEqual(target);
    const rotation = (await frame()).camera;
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2 - 55, bounds.y + bounds.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await frame()).camera).not.toEqual(rotation);
    for (const [button, mode] of [
      ["Robotu takip et", "follow"], ["Üstten", "top"], ["Filoyu kadraja al", "fit"], ["Kamerayı sıfırla", "free"],
    ]) {
      await page.getByRole("button", { name: button }).click();
      await expect.poll(async () => {
        const current = await frame();
        return [current.mode, current.transitioning];
      }).toEqual([mode, false]);
      if (mode === "follow") {
        const { camera: position, target, pose: root } = await frame();
        const view = (await viewport.locator("canvas").boundingBox())!;
        const camera = new PerspectiveCamera(42, view.width / view.height, .035, 90);
        camera.position.fromArray(position);
        camera.lookAt(new Vector3(...target));
        camera.updateMatrixWorld();
        const bodyTop = new Vector3(root[0], .192, root[2]).project(camera);
        const label = page.locator(".scene-label.selected");
        await expect(label).toBeVisible();
        const rect = (await label.boundingBox())!;
        expect(rect.y + rect.height).toBeLessThan(view.y + (1 - bodyTop.y) * view.height / 2);
      }
    }
    for (const [width, height] of [[1280, 850], [1440, 900], [1920, 1080], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await expect(viewport.locator("canvas")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await openRobot(page);
    await page.getByRole("button", { name: "Ayrıntıları kapat" }).click();
    await expect(page.locator(".robot-details")).toHaveCount(0);
  } finally {
    clearInterval(timer);
  }
});

test("keeps product and TF validity separate, clears the observed plan at an epoch fence", async ({ page }) => {
  await trace(page);
  let socket!: WebSocketRoute;
  let tf!: ReturnType<typeof telemetry>;
  let connectionCount = 0;
  let initialConnection = true;
  await feed(page, (route) => {
    connectionCount++;
    socket = route;
    const epoch = tf?.epoch() ?? 0;
    tf = telemetry(route, epoch);
    if (initialConnection) { initialConnection = false; return; }
    route.send(JSON.stringify({ ...fixture, sequence: fixture.sequence + 3 }));
  });
  await page.goto("/?trace=1");
  await expect.poll(() => !!socket).toBe(true);
  socket.send('{"type":"heartbeat"}');
  const keepAlive = setInterval(() => socket.send('{"type":"heartbeat"}'), 400);
  const details = page.locator(".robot-details");
  const state = details.getByTestId("tf-status");
  socket.send(JSON.stringify(fixture));
  await openRobot(page);
  await expect(details.getByRole("meter")).toBeVisible();
  await expect(state).toHaveText("NO_DATA");
  await expect(page.locator(".scene-label:visible")).toHaveCount(0);
  tf.connect();
  tf.poses();
  await expect(state).toHaveText("LIVE");
  tf.plan(valid.robot_id, "/robot_beta/plan");
  await expect(details.getByText("Durum B", { exact: true })).toHaveCount(0);
  tf.plan(valid.robot_id);
  await expect(details.getByText("Durum B", { exact: true })).toBeVisible();
  await expect(details.getByTestId("plan-status")).toContainText("Güncel");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "plan_robot_alpha")))
    .toEqual([[-2, expect.closeTo(0.039), -1], [-1, expect.closeTo(0.039), -0]]);
  await page.getByLabel(/Gözlemlenen Nav2 planı/).uncheck();
  await expect(page.getByLabel(/Gözlemlenen Nav2 planı/)).not.toBeChecked();
  tf.sample(valid.robot_id, -1.9, 1, 1_200_000_000);
  tf.status(valid.robot_id, "STALE");
  tf.sample(valid.robot_id, -1.8, 1, 1_300_000_000);
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "trail_robot_alpha")?.length)).toBe(3);
  expect(await page.evaluate(() => Reflect.get(window, "trail_robot_alpha")?.at(-1)?.start)).toBe(true);
  tf.status(valid.robot_id, "STALE");
  tf.poses();
  await expect(state).toHaveText("STALE");
  await expect(page.locator('.scene-label[data-robot-id="robot_alpha"]')).toHaveText("robot_alphaSTALE");
  await expect(details.getByTestId("plan-status")).toHaveText("Bayat / Gizli");
  tf.sample(invalid.robot_id, 2, -1, 1_400_000_000);
  await expect(page.locator(".scene-indicator")).toHaveText("WAITING FOR TF");
  await expect.poll(() => page.evaluate(() => Object.fromEntries(
    Reflect.get(window, "scene_frame")?.robots.map(({ robot_id, status }: { robot_id: string; status: string }) => [robot_id, status]) ?? [])))
    .toEqual({ robot_alpha: "STALE", robot_beta: "LIVE" });
  socket.send(JSON.stringify({ ...fixture, sequence: fixture.sequence + 1 }));
  await expect(details.getByRole("meter")).toBeVisible();
  tf.rewind();
  await expect(state).toHaveText("NO_DATA");
  await expect(details.getByText("Durum B", { exact: true })).toHaveCount(0);
  socket.send('{"type":"product_unavailable"}');
  tf.poses();
  await expect(state).toHaveText("LIVE");
  await expect(details.getByRole("meter")).toHaveCount(0);
  await expect(details.getByText(/Ürün akışı kesildi/)).toBeVisible();
  socket.send('{"type":"scene_disconnected"}');
  await expect(state).toHaveText("STALE");
  tf.connect();
  tf.poses();
  await expect(state).toHaveText("LIVE");
  clearInterval(keepAlive);
});

test("keeps TF live across product-only outage on one open socket", async ({ page }) => {
  let socket!: WebSocketRoute;
  let connectionCount = 0;
  await feed(page, (route) => { socket = route; connectionCount++; });
  await page.goto("/");
  await expect.poll(() => !!socket).toBe(true);
  const keepAlive = setInterval(() => socket.send('{"type":"heartbeat"}'), 400);
  try {
    const tf = telemetry(socket);
    socket.send(JSON.stringify(fixture));
    tf.connect();
    tf.poses();
    await openRobot(page);
    const details = page.locator(".robot-details");
    await expect(details.getByTestId("tf-status")).toHaveText("LIVE");
    const stableConnections = connectionCount;
    socket.send('{"type":"product_unavailable"}');
    tf.poses();
    await expect(details.getByRole("meter")).toHaveCount(0);
    await expect(details.getByTestId("tf-status")).toHaveText("LIVE");
    await page.waitForTimeout(300);
    expect(connectionCount).toBe(stableConnections);
    socket.send(JSON.stringify({ ...fixture, sequence: fixture.sequence + 1 }));
    await expect(details.getByRole("meter")).toBeVisible();
    expect(connectionCount).toBe(stableConnections);
  } finally {
    clearInterval(keepAlive);
  }
});

test("transforms measured ROS axes and yaw and bounds interpolation", () => {
  expect(toScene({ ...pose, x: 4 })).toEqual([4, -1, Math.PI / 2]);
  expect(blendPose(pose, { x: 2, y: 3, yaw: Math.PI }, 22.5)).toEqual({ x: 1, y: 2, yaw: 3 * Math.PI / 4 });
  expect(blendPose(pose, { x: 2, y: 3, yaw: Math.PI }, 500)).toEqual({ x: 2, y: 3, yaw: Math.PI });
});


test("keeps the snapshot strip, warehouse, and fleet cards in view across responsive layouts", async ({ page }) => {
  let peer!: WebSocketRoute;
  const current = { ...fixture, robots: [valid, { ...invalid, charging: "NOT_CHARGING" as const }],
    task_counts: { total: 5, queued: 1, active: 2 } };
  await feed(page, (socket) => {
    peer = socket;
    socket.send(JSON.stringify(current));
    const tf = telemetry(socket);
    tf.connect();
    tf.poses();
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Fleet Manager" })).toBeVisible();
  await expect(page.getByText("SALT OKUNUR", { exact: true })).toBeVisible();
  await expect(page.getByText(/C5 · AŞAMA/)).toHaveCount(0);
  const metrics = page.getByLabel("Filo göstergeleri");
  await expect(metrics.locator(".metric").filter({ hasText: "Canlı telemetri" })).toHaveAttribute("title", /^Doğrulanmış kaynak/);
  await expect(metrics.locator(".metric").filter({ hasText: "Şarjda" })).toHaveAttribute("title", /^Doğrulanmış C4 ölçümü/);
  const metric = (label: string) => metrics.locator(".metric").filter({ hasText: label }).locator("dd");
  for (const [label, value] of [["Toplam robot", "2"], ["Canlı telemetri", "2"], ["Görevler", "2/5"], ["Şarjda", "1"]]) {
    await expect(metric(label)).toHaveText(value);
  }
  peer.send(JSON.stringify({ ...current, sequence: current.sequence + 1, task_counts: { total: 6, queued: 2, active: 2 } }));
  await expect(metric("Görevler")).toHaveText("2/6");
  const canvas = page.locator(".scene-viewport canvas");
  const cards = page.getByRole("button", { name: /^Robot seç:/ });
  for (const [width, height, minSceneHeight] of [[1440, 900, 535], [1280, 850, 485], [1920, 1080, 715], [390, 844, 300]]) {
    await page.setViewportSize({ width, height });
    await expect(canvas).toBeVisible();
    await expect.poll(async () => (await canvas.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(minSceneHeight);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(page.getByRole("button", { name: "Kamerayı sıfırla" })).toBeInViewport();
    if (width > 900) {
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height);
      expect((await metrics.boundingBox())!.height).toBeLessThan(52);
      expect((await cards.nth(0).boundingBox())!.y).toBe((await cards.nth(1).boundingBox())!.y);
      for (const card of await cards.all()) await expect(card).toBeInViewport({ ratio: 1 });
      const scene = (await page.locator(".scene-panel").boundingBox())!;
      const side = (await page.locator(".overview-side").boundingBox())!;
      expect(Math.abs(side.height - scene.height)).toBeLessThanOrEqual(1);
      expect(side.x).toBeGreaterThan(scene.x + scene.width);
      await openRobot(page);
      await expect(page.locator(".robot-details")).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("region", { name: "Aktif görevler" })).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height);
    } else {
      const secondCard = (await cards.nth(1).boundingBox())!;
      expect(secondCard.x + secondCard.width).toBeLessThanOrEqual(width);
    }
  }
  await cards.nth(1).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".robot-details").getByRole("heading", { name: invalid.robot_id })).toBeVisible();

  const extra = { ...valid, robot_id: "robot_gamma" };
  peer.send(JSON.stringify({ ...current, sequence: current.sequence + 2, robots: [...current.robots, extra] }));
  await expect(metric("Toplam robot")).toHaveText("3");
  await expect(cards).toHaveCount(3);
  for (const card of await cards.all()) await expect(card).toBeInViewport({ ratio: 1 });
  await cards.nth(2).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".robot-details").getByRole("heading", { name: extra.robot_id })).toBeVisible();
});

test("scrolls expanded details while keeping the panel heading and robot identity fixed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await feed(page, (socket) => socket.send(JSON.stringify(fixture)));
  await page.goto("/");
  await openRobot(page);
  const panel = page.locator(".robot-details");
  await panel.getByText("Konum ve ölçüm zamanı", { exact: true }).click();
  const identity = panel.getByRole("heading", { name: valid.robot_id });
  const title = page.getByRole("heading", { name: "Robotlar" });
  const before = await Promise.all([identity.boundingBox(), title.boundingBox()]);
  const scroller = panel.locator(".details-scroll");
  expect(await scroller.evaluate(e => {
    const details = e.querySelector(".measurement-details dl")!;
    for (let index = 0; index < 6; index++) details.append(...Array.from(details.children).slice(0, 6).map(row => row.cloneNode(true)));
    e.scrollTop = e.scrollHeight;
    return e.scrollTop;
  })).toBeGreaterThan(0);
  expect(await Promise.all([identity.boundingBox(), title.boundingBox()])).toEqual(before);
  expect(await panel.evaluate(e => e.scrollTop)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(720);
});

test("keeps close robots aligned to TF roots at multiple camera distances", async ({ page }) => {
  await trace(page);
  let tf!: ReturnType<typeof telemetry>;
  await feed(page, (socket) => {
    socket.send(JSON.stringify(fixture));
    tf = telemetry(socket);
    tf.connect();
    tf.sample(valid.robot_id, 0, 0);
    tf.sample(invalid.robot_id, 0.01, 0);
  });
  await page.goto("/?trace=1");
  const alpha = page.locator('.scene-label[data-robot-id="robot_alpha"]');
  const beta = page.locator('.scene-label[data-robot-id="robot_beta"]');
  const details = page.locator(".robot-details");
  const canvas = page.locator("canvas");
  let sampleTick = 0;
  const checkMarkers = async (selected: string) => {
    sampleTick++;
    tf.sample(valid.robot_id, 0, 0, 2_000_000_000 + sampleTick * 10 + 1);
    tf.sample(invalid.robot_id, .01, 0, 2_000_000_000 + sampleTick * 10 + 2);
    await expect(page.locator(".scene-indicator")).toHaveText("2/2 TF LIVE");
    const frame = await page.evaluate(() => Reflect.get(window, "scene_frame"));
    const view = (await canvas.boundingBox())!;
    const camera = new PerspectiveCamera(42, view.width / view.height, .035, 90);
    camera.position.fromArray(frame.camera);
    camera.lookAt(new Vector3(...frame.target));
    camera.updateMatrixWorld();
    expect(frame.robots.map((entry: { pose: number[] }) => entry.pose)).toEqual([[0, 0, -0], [.01, 0, -0]]);
    for (const root of frame.robots) {
      const marker = page.getByRole("button", { name: `3D işaretiyle seç: ${root.robot_id}` });
      await expect(marker).toBeVisible();
      await expect(marker).toHaveAttribute("aria-pressed", String(root.robot_id === selected));
      const rect = (await marker.boundingBox())!;
      const projected = new Vector3(...root.pose).project(camera);
      expect(rect.width).toBeGreaterThanOrEqual(24);
      expect(rect.height).toBeGreaterThanOrEqual(24);
      await expect.poll(async () => {
        const current = await page.locator(`[data-robot-id="${root.robot_id}"].scene-marker`).boundingBox();
        return current ? Math.max(Math.abs(current.x + current.width / 2 - view.x - (projected.x + 1) / 2 * view.width),
          Math.abs(current.y + current.height / 2 - view.y - (1 - projected.y) / 2 * view.height)) : Infinity;
      }).toBeLessThan(1);
      const forward = new Vector3(...root.pose).add(new Vector3(.27 * Math.cos(root.yaw), 0, -.27 * Math.sin(root.yaw))).project(camera);
      const heading = Math.atan2((projected.y - forward.y) * view.height, (forward.x - projected.x) * view.width);
      expect(await marker.evaluate(e => parseFloat(e.style.getPropertyValue("--heading")))).toBeCloseTo(heading, 5);
    }
    const label = selected === valid.robot_id ? alpha : beta;
    await expect(label).toHaveText(`${selected}LIVE`);
    const other = selected === valid.robot_id ? beta : alpha;
    await expect(other).toBeVisible();
    await expect(other).not.toHaveClass(/selected/);
    expect((await label.boundingBox())!.height).toBeLessThanOrEqual(26 * .8);
  };
  await warehouseReady(page);
  await expect(alpha).toBeVisible();
  await checkMarkers(valid.robot_id);
  const bounds = (await canvas.boundingBox())!;
  const camera = await page.evaluate(() => Reflect.get(window, "scene_frame").camera);
  await page.mouse.move(bounds.x + bounds.width / 3, bounds.y + bounds.height / 3);
  await page.mouse.wheel(0, 420);
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "scene_frame").camera)).not.toEqual(camera);
  await page.getByRole("button", { name: "Robot seç: robot_beta" }).click();
  await expect(details.getByRole("heading", { name: invalid.robot_id })).toBeVisible();
  await expect(beta).toBeVisible();
  await checkMarkers(invalid.robot_id);
});

test("refits an untouched camera but preserves zoom, orbit and pan across resize until reset", async ({ page }) => {
  await trace(page);
  await feed(page, (socket) => socket.send(JSON.stringify(fixture)));
  await page.goto("/?trace=1");
  const frame = () => page.evaluate(() => Reflect.get(window, "scene_frame"));
  await warehouseReady(page);
  const wide = await frame();
  const viewport = page.locator("canvas");
  await page.setViewportSize({ width: 1280, height: 850 });
  await expect.poll(async () => (await frame()).camera).not.toEqual(wide.camera);
  const compact = await frame();
  await page.setViewportSize({ width: 1440, height: 900 });
  const distance = (a: number[], b: number[]) => new Vector3(...a).distanceTo(new Vector3(...b));
  await expect.poll(async () => distance((await frame()).camera, wide.camera)).toBeLessThan(.005);
  const bounds = (await viewport.boundingBox())!;
  const x = bounds.x + bounds.width / 3, y = bounds.y + bounds.height / 3;
  for (const action of ["zoom", "orbit", "pan"]) {
    const before = await frame();
    await page.mouse.move(x, y);
    if (action === "zoom") await page.mouse.wheel(0, 250);
    else {
      const button = action === "pan" ? "right" : "left";
      await page.mouse.down({ button });
      await page.mouse.move(x + 35, y + 24, { steps: 5 });
      await page.mouse.up({ button });
    }
    await expect.poll(async () => distance((await frame()).camera, before.camera)).toBeGreaterThan(.1);
    // Let OrbitControls' damping settle before measuring the resize delta.
    await expect.poll(async () => {
      const prior = await frame();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const next = await frame();
      return distance(prior.camera, next.camera) + distance(prior.target, next.target);
    }).toBeLessThan(.00001);
    const manual = await frame();
    await page.setViewportSize({ width: 1280, height: 850 });
    await expect.poll(async () => (await frame()).at).toBeGreaterThan(manual.at);
    expect(distance((await frame()).camera, manual.camera)).toBeLessThan(.005);
    expect(distance((await frame()).target, manual.target)).toBeLessThan(.005);
    await page.getByRole("button", { name: "Kamerayı sıfırla" }).click();
    await expect.poll(async () => distance((await frame()).camera, compact.camera)).toBeLessThan(.005);
    expect(distance((await frame()).target, compact.target)).toBeLessThan(.005);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(async () => distance((await frame()).camera, wide.camera)).toBeLessThan(.005);
  }
});

for (const [state, taskId] of [["IDLE", null], ["EXECUTING_TASK", "task_test"]] as const) {
  test(`shows absent, fresh and expired observed plans with robot state ${state}`, async ({ page }) => {
    const product = { ...fixture, robots: [{ ...valid, state, active_task_id: taskId }, invalid] };
    let tf!: ReturnType<typeof telemetry>;
    let timer: ReturnType<typeof setInterval> | undefined;
    await feed(page, (socket) => {
      socket.send(JSON.stringify(product));
      tf = telemetry(socket);
      tf.connect();
      tf.poses();
      let sequence = product.sequence;
      timer = setInterval(() => {
        tf.poses();
        socket.send(JSON.stringify({ ...product, sequence: ++sequence }));
      }, 200);
    });
    try {
      await page.goto("/");
      await openRobot(page);
      const details = page.locator(".robot-details");
      const status = details.getByTestId("plan-status");
      await expect(details.getByTestId("tf-status")).toHaveText("LIVE");
      await expect(status).toHaveText("Plan yok");
      tf.plan(valid.robot_id);
      await expect(status).toHaveText("Güncel Durum B");
      await expect(status.getByText("Durum B")).toHaveAttribute("title", "Aktif Nav2 hedefiyle ilişki doğrulanmadı");
      await expect(status).toHaveText("Bayat / Gizli");
      await expect(details.getByTestId("tf-status")).toHaveText("LIVE");
    } finally {
      clearInterval(timer);
    }
  });
}

test("shows source-reported reception age separately from ROS timestamps", async ({ page }) => {
  let socket!: WebSocketRoute;
  await feed(page, (route) => {
    socket = route;
    route.send(JSON.stringify(fixture));
  });
  await page.goto("/");
  await openRobot(page);
  const details = page.locator(".robot-details");
  await expect(details.getByText("Az önce")).toBeVisible();
  const older = { ...valid, status_age_sec: 2.8 };
  socket.send(JSON.stringify({ ...fixture, sequence: 9, robots: [older] }));
  await expect(details.getByText("2 sn önce")).toBeVisible();
  await details.getByText("Konum ve ölçüm zamanı").click();
  await expect(details.getByText("1,000 sn · ROS zamanı")).toBeVisible();
  await expect(details.getByText("Ölçüm yok").first()).toBeVisible();
  socket.send('{"type":"product_unavailable"}');
  await expect(page.getByText(/Ürün akışı kesildi/)).toBeVisible();
  await expect(details.getByText("Veri eski")).toBeVisible();
  await expect(details.getByText("2 sn önce")).toHaveCount(0);
});

test("frames the warehouse bounds at desktop and mobile aspect ratios", () => {
  const corners: Vector3[] = [];
  for (const x of [-7, 7]) for (const y of [-.175, 1.7]) for (const z of [-7, 7]) corners.push(new Vector3(x, y, z));
  for (const aspect of [1.65, 1.8, 2, 1.1, .8]) {
    for (const top of [false, true]) {
      const target = new Vector3();
      const offset = new Vector3();
      const camera = new PerspectiveCamera(42, aspect, .035, 90);
      frameWarehouse(corners, camera.fov, aspect, top, target, offset);
      camera.position.copy(target).add(offset);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      const projected = corners.map((point) => point.clone().project(camera));
      const verticalLimit = top ? .90 : .94;
      expect(projected.every(({ x, y, z }) => Math.abs(x) <= .901 && Math.abs(y) <= verticalLimit + .001 && Math.abs(z) < 1)).toBe(true);
      const limitingAxis = Math.max(...projected.map(({ x, y }) => Math.max(Math.abs(x) / .90, Math.abs(y) / verticalLimit)));
      expect(limitingAxis).toBeCloseTo(1, 5);
    }
  }
});

test("formats ROS time without clock conversion and masks an invalid age", () => {
  expect(simTime("1234567890123456789")).toBe("1234567890,123 sn · ROS zamanı");
  expect(simTime(null)).toBe("Ölçüm yok");
  expect(telemetryAge(15.8, "LIVE")).toBe("15 sn önce");
  expect(telemetryAge(.1, "STALE")).toBe("Veri eski");
  expect(telemetryAge(.1, "BLOCKED")).toBe("Oturum blokeli");
  expect(telemetryAge(null, "LIVE")).toBe("Ölçüm yok");
});

test("disposes orbit listeners and the WebGL context when leaving the overview", async ({ page }) => {
  await page.addInitScript(() => {
    const remove = HTMLCanvasElement.prototype.removeEventListener;
    HTMLCanvasElement.prototype.removeEventListener = function (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) {
      if (type === "pointerdown") this.dataset.orbitDisposed = "true";
      remove.call(this, type, listener, options);
    };
  });
  await trace(page);
  await feed(page, (socket) => socket.send(JSON.stringify(fixture)));
  await page.goto("/?trace=1");
  await expect.poll(() => page.evaluate(() => Boolean(Reflect.get(window, "scene_frame")))).toBe(true);
  const canvas = await page.locator(".scene-viewport canvas").elementHandle();
  await canvas.evaluate((node) => node.addEventListener("webglcontextlost", () => { node.dataset.contextLost = "true"; }));
  await openPage(page, "Görevler");
  await expect.poll(() => canvas.evaluate((node) => [node.isConnected, node.dataset.orbitDisposed, node.dataset.contextLost]))
    .toEqual([false, "true", "true"]);
  await openPage(page, "Genel görünüm");
  await expect(page.locator(".scene-viewport canvas")).toBeVisible();
});

test("places verified operation markers on map coordinates and prioritizes the selected robot's task", async ({ page }) => {
  await trace(page);
  let socket: WebSocketRoute | undefined;
  const park = { ...fixture.stations[0], station_id: "park_test", station_type: "PARKING" as const,
    pose: { ...pose, x: -2.4, y: -1.1 }, state: "FREE" as const, charging: "NOT_APPLICABLE" as const,
    occupied_by_robot_id: null, reserved_by_robot_id: null, charging_robot_id: null };
  const otherTask = { ...fixture.tasks[0], task_id: "other_task", pickup: { ...pose, x: 3.4, y: -1.8 },
    dropoff: { ...pose, x: -3.2, y: 2.4 }, assigned_robot_id: valid.robot_id };
  const snapshot = { ...fixture, robots: [{ ...valid, active_task_id: otherTask.task_id }, invalid],
    stations: [...fixture.stations, park, { ...park, station_id: "no_pose", pose: null },
      { ...park, station_id: "wrong_frame", pose: { ...pose, frame_id: "odom" } }],
    tasks: [otherTask, fixture.tasks[0]] };
  await feed(page, (route) => {
    socket = route;
    route.send(JSON.stringify(snapshot));
    const tf = telemetry(route);
    tf.connect();
    tf.poses();
  });
  await page.goto("/?trace=1");
  const point = (id: string) => page.locator(`.scene-point-tooltip[data-operation-point="${id}"]`);
  const initialPoints = () => page.evaluate(() => Reflect.get(window, "scene_frame")?.points.map(({ key }: { key: string }) => key));
  await expect.poll(initialPoints).toContain("pickup:other_task");
  await openRobot(page);
  const ownership = page.locator(".robot-details details").filter({ hasText: "İstasyon sahipliği" });
  await ownership.getByText("İstasyon sahipliği", { exact: true }).click();
  await expect(ownership.getByText("dock_test · İşgal altında", { exact: true })).toBeVisible();
  await expect(ownership.getByText("robot_alpha", { exact: true })).toHaveCount(2);
  const marker = page.locator('button[data-robot-id="robot_alpha"]');
  await expect(marker).toHaveClass(/state-charging/);
  const preview = page.locator(".robot-details");
  await expect(preview).toContainText("Şarj oluyor");
  await expect(page.locator("canvas")).toHaveCount(1);
  await expect.poll(initialPoints).toContain("station:park_test");
  await expect.poll(initialPoints).not.toContain("station:no_pose");
  await expect.poll(initialPoints).not.toContain("station:wrong_frame");
  const drawnPoints = () => page.evaluate(() => Reflect.get(window, "scene_frame")?.points
    .filter(({ key }: { key: string }) => !key.startsWith("bay:"))
    .map(({ key, position, yaw }: { key: string; position: number[]; yaw: number }) => [key, position, yaw]));
  await expect.poll(drawnPoints).toContainEqual(["pickup:other_task", [3.4, 0, 1.8], pose.yaw]);
  await expect.poll(drawnPoints).toContainEqual(["dropoff:other_task", [-3.2, 0, -2.4], pose.yaw]);
  await expect.poll(drawnPoints).toContainEqual(["station:park_test", [-2.4, 0, 1.1], pose.yaw]);
  await expect.poll(drawnPoints).toContainEqual(["station:dock_test", [1, 0, -1], pose.yaw]);
  const dockMarker = page.locator("canvas");
  const canvasBox = (await dockMarker.boundingBox())!;
  const frameForDock = await page.evaluate(() => Reflect.get(window, "scene_frame"));
  const cameraForDock = new PerspectiveCamera(42, canvasBox.width / canvasBox.height, .035, 90);
  cameraForDock.position.fromArray(frameForDock.camera);
  cameraForDock.lookAt(new Vector3(...frameForDock.target));
  cameraForDock.updateMatrixWorld();
  const dockScreen = new Vector3(1, 0, -1).project(cameraForDock);
  await page.mouse.move(canvasBox.x + (dockScreen.x + 1) / 2 * canvasBox.width,
    canvasBox.y + (1 - dockScreen.y) / 2 * canvasBox.height);
  await expect(point("station:dock_test")).toContainText("Şarj alanı");
  const renderedPoints = await page.evaluate(() => Reflect.get(window, "scene_frame").points);
  const dock = renderedPoints.find((item: { key: string }) => item.key === "station:dock_test");
  const parked = renderedPoints.find((item: { key: string }) => item.key === "station:park_test");
  expect(dock).toMatchObject({ owner: "robot_alpha", chargingRobot: "robot_alpha" });
  expect(dock.dockPosition[0]).toBeCloseTo(1);
  expect(dock.dockOffset).toBeGreaterThan(0);
  expect(dock.dockPosition[2]).toBeCloseTo(dock.position[2] - dock.dockOffset);
  expect(parked.dockPosition).toBeUndefined();
  for (const point of renderedPoints) {
    expect(point.padSize[0]).toBeGreaterThan(.3);
    expect(point.padSize[0]).toBeLessThan(1);
    expect(point.padSize[2]).toBeGreaterThan(.3);
    expect(point.padSize[2]).toBeLessThan(1);
    expect(point.padPosition[0]).toBeCloseTo(point.position[0]);
    expect(point.padPosition[2]).toBeCloseTo(point.position[2]);
    expect(point.padPosition[1]).toBeGreaterThan(-.032);
    expect(point.padPosition[1]).toBeLessThan(0);
    if (!["neutral", "unknown", "SAFE_WAITING"].includes(point.kind)) expect(point.symbol).toBe(true);
  }
  await page.getByRole("button", { name: "Robot seç: robot_beta", exact: true }).click();
  await expect.poll(initialPoints).toContain("pickup:task_test");
  await expect.poll(initialPoints).not.toContain("pickup:other_task");
  // This task uses the same map pose for both steps. Keep both halves and their own symbols.
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "scene_frame")?.points
    .filter(({ id }: { id: string }) => id === "task_test")
    .map(({ padSize, padPosition }: { padSize: number[]; padPosition: number[] }) =>
      [Number(padSize[0].toFixed(2)), Number(padPosition[0].toFixed(2))]))).toEqual([[.46, 0], [.46, 0]]);
  await expect(preview).not.toContainText("Şarj oluyor");
  await page.getByRole("button", { name: "Robot seç: robot_alpha", exact: true }).click();
  socket!.send(JSON.stringify({ ...snapshot, sequence: snapshot.sequence + 1, tasks: [],
    robots: [{ ...valid, telemetry: "STALE", battery_reliability: "STALE" }, invalid] }));
  await expect.poll(initialPoints).not.toContain("pickup:other_task");
  await expect.poll(drawnPoints).toHaveLength(2);
  await expect.poll(initialPoints).toContain("station:dock_test");
  const dockAfterStale = () => page.evaluate(() => Reflect.get(window, "scene_frame").points
    .find(({ key }: { key: string }) => key === "station:dock_test"));
  await expect.poll(dockAfterStale).toMatchObject({ owner: undefined, chargingRobot: undefined,
    detail: "İşgal altında" });
  await expect(marker).not.toHaveAttribute("data-charging", "true");
  await socket!.close();
  await expect.poll(dockAfterStale).toMatchObject({ owner: undefined, chargingRobot: undefined,
    detail: "Son eşitleme" });
});

test("keeps the validated grid and edited camera without a GLB dependency", async ({ page }) => {
  await trace(page);
  await feed(page, (route) => {
    route.send(JSON.stringify(fixture));
    const tf = telemetry(route);
    tf.connect();
    tf.poses();
  });
  await page.goto("/?trace=1");
  const frame = () => page.evaluate(() => Reflect.get(window, "scene_frame"));
  await expect.poll(async () => (await frame())?.warehouse).toBe("grid");
  const original = await frame();
  const canvas = (await page.locator("canvas").boundingBox())!;
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  await page.mouse.wheel(0, -260);
  await expect.poll(async () => (await frame())?.camera).not.toEqual(original.camera);
  const edited = await frame();
  await page.getByRole("button", { name: "Üstten", exact: true }).click();
  await expect.poll(async () => (await frame())?.warehouse).toBe("grid");
  expect((await frame()).camera.every(Number.isFinite)).toBe(true);
  expect(edited.camera.every(Number.isFinite)).toBe(true);
});

test("keeps live robots and camera controls on the validated grid", async ({ page }) => {
  await trace(page);
  await feed(page, (route) => {
    route.send(JSON.stringify(fixture));
    const tf = telemetry(route);
    tf.connect();
    tf.poses();
  });
  await page.goto("/?trace=1");
  await expect(page.locator(".scene-indicator")).toHaveText("2/2 TF LIVE");
  await page.getByRole("button", { name: "Üstten", exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const frame = Reflect.get(window, "scene_frame");
    return [frame?.warehouse, frame?.mode, frame?.transitioning];
  })).toEqual(["grid", "top", false]);
});

test("frames the walls and keeps raised decor outside the open operations floor", async ({ page }) => {
  await trace(page);
  await feed(page, (socket) => socket.send(JSON.stringify(fixture)));
  await page.goto("/?trace=1");
  await warehouseReady(page);
  const { storage, decor, corners, frame } = await page.evaluate(() => ({
    storage: Reflect.get(window, "scene_storage"),
    decor: Reflect.get(window, "scene_decor-bounds").boxes,
    corners: Reflect.get(window, "scene_warehouse-bounds") as number[][],
    frame: Reflect.get(window, "scene_frame"),
  }));
  expect(frame.warehouse).toBe("grid");
  expect(storage).toEqual([]);
  const names = decor.map(({ name }: { name: string }) => name);
  for (const name of ["rack_A1", "rack_B2", "rack_E2", "wall_south_1"]) expect(names).toContain(name);
  expect(decor.some(({ max }: { max: number[] }) => max[1] > 1.5)).toBe(true);
  expect(corners.length).toBeGreaterThanOrEqual(8);
  expect(frame.camera.every(Number.isFinite)).toBe(true);
  expect(frame.cutaway.every((name: string) => names.includes(name))).toBe(true);

  const view = (await page.locator("canvas").boundingBox())!;
  const camera = new PerspectiveCamera(42, view.width / view.height, .035, 90);
  camera.position.fromArray(frame.camera);
  camera.lookAt(new Vector3(...frame.target));
  camera.updateMatrixWorld();
  const projected = corners.map(point => new Vector3().fromArray(point).project(camera));
  expect(Math.max(...projected.map(({ x }) => Math.abs(x)))).toBeLessThan(.96);
  expect(Math.max(...projected.map(({ y }) => Math.abs(y)))).toBeLessThan(.96);
});

test("cuts away obstructing grid decor and restores the default view", async ({ page }) => {
  await trace(page);
  await feed(page, (socket) => {
    socket.send(JSON.stringify(fixture));
    const tf = telemetry(socket);
    tf.connect();
    tf.sample(valid.robot_id, 0, 3.8);
    tf.sample(invalid.robot_id, 1, 1);
  });
  await page.goto("/?trace=1");
  await warehouseReady(page);
  const frame = () => page.evaluate(() => Reflect.get(window, "scene_frame"));
  const initialCutaway = (await frame()).cutaway as string[];
  expect(initialCutaway.every((name: string) => ["wall_south_1", "rack_B2"].includes(name))).toBe(true);
  const view = (await page.locator("canvas").boundingBox())!;
  const x = view.x + view.width / 2;
  const y = view.y + view.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + .46 * view.height, y - .14 * view.height, { steps: 18 });
  await page.mouse.up();
  await expect.poll(async () => (await frame()).cutaway.length).toBeGreaterThan(0);
  expect((await frame()).robots[0].pose).toEqual([0, 0, -3.8]);
  await page.getByRole("button", { name: "Kamerayı sıfırla", exact: true }).click();
  await expect.poll(async () => {
    const current = await frame();
    return [current.transitioning, current.cutaway];
  }).toEqual([false, initialCutaway]);
  const marker = page.locator('button[data-robot-id="robot_alpha"]');
  await expect(marker).toBeVisible();
  await expect(marker).toHaveCSS("width", "34px");
});

test("keeps nearby task pads distinct and anchors the selected label to the correct robot", async ({ page }) => {
  await trace(page);
  const id = "shipment-very-long-order-0217";
  const pickup = { ...pose, x: -3.4, y: 3.20 };
  const dropoff = { ...pose, x: -3.32, y: 3.24 };
  await feed(page, (socket) => {
    socket.send(JSON.stringify({ ...fixture, tasks: [{ ...fixture.tasks[0], task_id: id, pickup, dropoff }],
      robots: [valid, { ...invalid, active_task_id: id }] }));
    const tf = telemetry(socket);
    tf.connect();
    tf.sample(valid.robot_id, pickup.x, pickup.y);
    tf.sample(invalid.robot_id, pickup.x + .01, pickup.y);
  });
  await page.goto("/?trace=1");
  await warehouseReady(page);
  const selected = page.locator(".scene-label.selected");
  await expect(selected).toHaveAttribute("data-robot-id", valid.robot_id);
  await expect(selected).toBeVisible();
  await expect(page.locator(`.scene-label[data-robot-id="${invalid.robot_id}"]`)).toBeVisible();
  await expect(page.locator(`.scene-label[data-robot-id="${invalid.robot_id}"]`)).not.toHaveClass(/selected/);
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "scene_frame")?.points.filter(
    ({ id: pointId }: { id: string }) => pointId === "shipment-very-long-order-0217").length)).toBe(2);
  const frame = await page.evaluate(() => Reflect.get(window, "scene_frame"));
  expect(frame.points.filter(({ id: pointId }: { id: string }) => pointId === id).map(
    ({ position, symbol }: { position: number[]; symbol: boolean }) => [position, symbol]
  )).toEqual([[[pickup.x, 0, -pickup.y], true], [[dropoff.x, 0, -dropoff.y], true]]);
  const rects = await page.locator(".scene-label:visible, .scene-point-tooltip:visible").evaluateAll(elements =>
    elements.map(e => e.getBoundingClientRect().toJSON()));
  for (let i = 0; i < rects.length; i++) for (const b of rects.slice(i + 1)) {
    const a = rects[i];
    expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true);
  }
});

test("cuts diagonal overlap at the shared bisector and leaves distant pads square", () => {
  const dx = .31, dy = -.14, middle = (dx * dx + dy * dy) / 2;
  const pickup = taskPad(dx, dy, true)!;
  const dropoff = taskPad(-dx, -dy, false)!;
  const projection = (x: number, y: number) => x * dx + y * dy;
  expect(pickup.vertices.every(([x, y]) => projection(x, y) <= middle + 1e-12)).toBe(true);
  expect(dropoff.vertices.every(([x, y]) => projection(x + dx, y + dy) >= middle - 1e-12)).toBe(true);
  expect(pickup.vertices.some(([x, y]) => Math.abs(projection(x, y) - middle) < 1e-12)).toBe(true);
  expect(taskPad(.95, -.14, true)).toBeUndefined();
});

test("picks endpoints by location name, pulses hovered bays and previews the pickup-dropoff link", async ({ page }) => {
  await trace(page);
  const { staticWarehouse } = await import("../src/scene/warehouseProfile.generated");
  await page.route("**/api/task-catalog", route => route.fulfill({ json: {
    layout: staticWarehouse.layout, enabled: true, profile_digest: staticWarehouse.profile_digest,
    backend_session_id: backend, source_session_id: producer,
  } }));
  await feed(page, socket => socket.send(JSON.stringify(fixture)));
  await page.goto("/?trace=1");
  await warehouseReady(page);
  const picker = page.getByRole("form", { name: "Görev ata" });
  const chip = (label: string) => picker.getByRole("button", { name: new RegExp(`^${label} · `) });
  const bay = (id: string) => page.locator(`.scene-bay-label[data-bay-id="${id}"]`);
  const preview = () => page.evaluate(() => Reflect.get(window, "scene_frame")?.preview);
  await expect(bay("pick_A1")).toHaveText("A1");
  await expect(bay("delivery-01")).toHaveText("S1");
  await expect(chip("A1")).toBeEnabled();
  await expect(chip("M1")).toBeEnabled();
  await expect(chip("P1")).toBeDisabled();
  await chip("A1").hover();
  await expect(bay("pick_A1")).toHaveAttribute("data-pulse", "true");
  await chip("A1").click();
  await expect(bay("pick_A1")).toHaveAttribute("data-selected", "pickup");
  await expect(picker.getByLabel("Alma noktası")).toHaveText("A1");
  await expect(chip("M1")).toBeDisabled();
  await chip("A1").click();
  await expect(picker.getByLabel("Alma noktası")).toHaveText("—");
  await expect(bay("pick_A1")).not.toHaveAttribute("data-selected");
  await expect(chip("M1")).toBeEnabled();
  await chip("A1").click();
  await expect(picker.getByLabel("Alma noktası")).toHaveText("A1");
  await expect(chip("B2")).toBeEnabled();
  await chip("P1").hover();
  await expect(bay("packing_1")).toHaveAttribute("data-pulse", "true");
  await expect(bay("pick_A1")).not.toHaveAttribute("data-pulse");
  await expect.poll(preview).toEqual(["pick_A1", "packing_1"]);
  await chip("P1").click();
  await page.mouse.move(0, 0);
  await expect(bay("packing_1")).toHaveAttribute("data-selected", "dropoff");
  await expect(picker.getByLabel("Teslim noktası")).toHaveText("P1");
  await expect(picker.getByRole("button", { name: "Görevi gönder" })).toBeEnabled();
  await expect.poll(preview).toEqual(["pick_A1", "packing_1"]);
  const priority = picker.getByRole("radiogroup", { name: "Öncelik" });
  await expect(priority.getByRole("radio", { name: "Düşük" })).toHaveAttribute("aria-checked", "true");
  await priority.getByRole("radio", { name: "Yüksek" }).click();
  await expect(priority.getByRole("radio", { name: "Yüksek" })).toHaveAttribute("aria-checked", "true");
  await expect(priority.getByRole("radio", { name: "Düşük" })).toHaveAttribute("aria-checked", "false");
  await chip("S1").click();
  await expect(picker.getByLabel("Alma noktası")).toHaveText("A1");
  await expect(picker.getByLabel("Teslim noktası")).toHaveText("S1");
  await expect.poll(preview).toEqual(["pick_A1", "delivery-01"]);
  await chip("S1").click();
  await expect(picker.getByLabel("Teslim noktası")).toHaveText("—");
  await expect(picker.getByLabel("Alma noktası")).toHaveText("A1");
  await expect(chip("P1")).toBeEnabled();
  await chip("P1").click();
  await picker.getByRole("button", { name: "Seçimi temizle" }).click();
  await expect.poll(preview).toBeNull();
  await expect(bay("pick_A1")).not.toHaveAttribute("data-selected");
});

test("cancels an unloaded task after confirmation, shows the stop wait and keeps HIGH locked", async ({ page }) => {
  const { staticWarehouse } = await import("../src/scene/warehouseProfile.generated");
  await page.route("**/api/task-catalog", route => route.fulfill({ json: {
    layout: staticWarehouse.layout, enabled: true, profile_digest: staticWarehouse.profile_digest,
    backend_session_id: backend, source_session_id: producer,
  } }));
  const low = { ...fixture.tasks[0], task_id: "web-low", priority: "LOW" as const, assigned_robot_id: "robot_alpha",
    status: "EXECUTING", cancellable: true };
  const queued = { ...low, task_id: "web-queued", status: "QUEUED", assigned_robot_id: null };
  const snapshot = { ...fixture, tasks: [low, queued, fixture.tasks[0]] };
  let socket!: WebSocketRoute;
  await feed(page, route => { socket = route; route.send(JSON.stringify(snapshot)); });
  const requests: { url: string; body: Record<string, string> }[] = [];
  await page.route("**/api/tasks/*/cancel", async route => {
    const body = route.request().postDataJSON();
    requests.push({ url: route.request().url(), body });
    if (route.request().url().includes("web-queued")) {
      await route.fulfill({ status: 409, json: { detail: "Görev artık açık değil" } });
    } else await route.fulfill({ status: 202, json: { task_id: "web-low", outcome: "CANCEL_REQUESTED" } });
  });
  await page.goto("/");
  const panel = page.getByRole("region", { name: "Aktif görevler" });
  await expect(panel.getByRole("button", { name: "Görevi iptal et: web-low" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Görevi iptal et: task_test" })).toHaveCount(0);
  await expect(panel.locator(".task-cancel.locked")).toHaveAttribute("title", "Yüksek öncelikli görev iptal edilemez");
  await panel.getByRole("button", { name: "Görevi iptal et: web-low" }).click();
  await expect(panel.getByText("Görev iptal edilsin mi?")).toBeVisible();
  await panel.getByRole("button", { name: "Vazgeç" }).click();
  expect(requests).toHaveLength(0);
  await panel.getByRole("button", { name: "Görevi iptal et: web-low" }).click();
  await panel.getByRole("button", { name: "İptal et", exact: true }).click();
  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0].url).toMatch(/\/api\/tasks\/web-low\/cancel$/);
  expect(requests[0].body.source_session_id).toBe(producer);
  expect(requests[0].body.request_id).toMatch(/^[0-9a-f-]{36}$/);
  socket.send(JSON.stringify({ ...snapshot, sequence: snapshot.sequence + 1,
    tasks: [{ ...low, cancellable: false, cancel_pending: true }, queued, fixture.tasks[0]] }));
  await expect(panel.getByRole("status").filter({ hasText: "İptal ediliyor" })).toBeAttached();
  await expect(panel.getByRole("button", { name: "Görevi iptal et: web-low" })).toHaveCount(0);
  await panel.getByRole("button", { name: "Görevi iptal et: web-queued" }).click();
  await panel.getByRole("button", { name: "İptal et", exact: true }).click();
  await expect(panel.getByRole("alert")).toHaveText("Görev artık açık değil");
  socket.send(JSON.stringify({ ...snapshot, sequence: snapshot.sequence + 2,
    tasks: [{ ...low, status: "CANCELED", cancellable: false, cancel_pending: false }, fixture.tasks[0]] }));
  await expect(page.getByRole("region", { name: "Son sonuçlar" }).getByTitle("web-low · İptal edildi")).toBeVisible();
});

test("carries a carton only on robots whose live Executor status reports a load", async ({ page }) => {
  await trace(page);
  let socket!: WebSocketRoute;
  await feed(page, route => {
    socket = route;
    route.send(JSON.stringify({ ...fixture, robots: [{ ...valid, loaded: true }, { ...invalid, loaded: false }] }));
    const tf = telemetry(route);
    tf.connect();
    tf.poses();
  });
  await page.goto("/?trace=1");
  const loaded = () => page.evaluate(() => Object.fromEntries((Reflect.get(window, "scene_frame")?.robots ?? [])
    .map(({ robot_id, loaded }: { robot_id: string; loaded: boolean }) => [robot_id, loaded])));
  await expect.poll(loaded).toEqual({ robot_alpha: true, robot_beta: false });
  socket.send(JSON.stringify({ ...fixture, sequence: fixture.sequence + 1,
    robots: [{ ...valid, loaded: true, telemetry: "STALE" }, { ...invalid, loaded: true }] }));
  await expect.poll(loaded).toEqual({ robot_alpha: false, robot_beta: true });
});
