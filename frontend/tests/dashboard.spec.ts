import { expect, test, type Page, type Route, type WebSocketRoute } from "@playwright/test";
import { PerspectiveCamera, Vector3 } from "three";
import { blendPose, toScene } from "../src/scene/coordinates";
import { frameWarehouse } from "../src/scene/framing";
import { simTime, telemetryAge } from "../src/presentation";
import type { Fleet, Robot } from "../src/fleet";

import { backend, producer, restarted, pose, valid, invalid, fixture, feed, telemetry } from "./dashboard-fixtures";
import { taskPad } from "../src/scene/taskPad";
import { warehouseLayoutSchema } from "../src/scene/gridLayout";
import { carrierSurfaceY, cartonHeight, robotVisualScale } from "../src/scene/Burger";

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

/** Opens a robot's detail in the Robots tab from an overview tile or the robots list. */
async function openRobot(page: Page, id: string = valid.robot_id) {
  const heading = page.locator(".robot-details").getByRole("heading", { name: id, exact: true });
  if (await heading.isVisible()) return;
  const back = page.getByRole("button", { name: "Robot listesine dön" });
  if (await back.isVisible()) await back.click();
  await page.getByRole("button", { name: `Robot seç: ${id}`, exact: true }).click();
  await expect(heading).toBeVisible();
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
  // A tile click opens the robot in the Robots tab; the overview no longer carries an inline card.
  await expect(page.getByRole("tab", { name: "Robotlar" })).toHaveAttribute("aria-selected", "true");
  await expect(details.getByRole("meter")).toHaveAttribute("aria-valuenow", "72.5");
  await page.getByRole("button", { name: "Robot listesine dön" }).click();
  await expect(details).toHaveCount(0);
  const beta = page.getByRole("button", { name: "Robot seç: robot_beta" });
  await beta.focus();
  await page.keyboard.press("Enter");
  await expect(details.getByRole("heading", { name: "robot_beta" })).toBeVisible();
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
    await page.getByRole("button", { name: "Robot listesine dön" }).click();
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
  await expect(page.locator('.scene-label[data-robot-id="robot_alpha"]')).toHaveText("robot_alpha");
  await expect(page.locator('.scene-label[data-robot-id="robot_alpha"] .scene-label-dot')).toHaveAttribute("data-status", "STALE");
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
      await expect(page.locator(".robot-details").getByRole("heading", { name: valid.robot_id })).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("heading", { name: "Robotlar" })).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height);
      await page.getByRole("tab", { name: "Genel görünüm" }).click();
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
  await page.getByRole("tab", { name: "Genel görünüm" }).click();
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
  const identity = panel.getByRole("heading", { name: valid.robot_id });
  const title = page.getByRole("heading", { name: "Robotlar" });
  const before = await Promise.all([identity.boundingBox(), title.boundingBox()]);
  // The Robots tab scrolls its body; the tab heading stays and the robot header is sticky.
  const scroller = page.locator(".robots-panel .tasks-scroll");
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
    await expect(label).toHaveText(selected);
    await expect(label.locator(".scene-label-dot")).toHaveAttribute("data-status", "LIVE");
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
  await openRobot(page, invalid.robot_id);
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
  await openRobot(page, "robot_beta");
  await expect.poll(initialPoints).toContain("pickup:task_test");
  await expect.poll(initialPoints).not.toContain("pickup:other_task");
  // This task uses the same map pose for both steps. Keep both halves and their own symbols.
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "scene_frame")?.points
    .filter(({ id }: { id: string }) => id === "task_test")
    .map(({ padSize, padPosition }: { padSize: number[]; padPosition: number[] }) =>
      [Number(padSize[0].toFixed(2)), Number(padPosition[0].toFixed(2))]))).toEqual([[.46, 0], [.46, 0]]);
  await expect(preview).not.toContainText("Şarj oluyor");
  await openRobot(page, "robot_alpha");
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

test("keeps the carrier fitted and slides the carton on live load changes", async ({ page }) => {
  await trace(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => window.addEventListener("fleet-visualizer:frame", event => {
    for (const robot of (event as CustomEvent).detail.robots) {
      if (robot.robot_id !== "robot_beta" || !(robot.cargoProgress > 0 && robot.cargoProgress < 1)) continue;
      Reflect.set(window, robot.loaded ? "scene_loading_carton" : "scene_unloading_carton", true);
    }
  }));
  let socket!: WebSocketRoute;
  await feed(page, route => {
    socket = route;
    route.send(JSON.stringify({ ...fixture, robots: [{ ...valid, loaded: true }, { ...invalid, loaded: false }] }));
    const tf = telemetry(route);
    tf.connect();
    tf.poses();
  });
  await page.goto("/?trace=1");
  const cargo = () => page.evaluate(() => Object.fromEntries((Reflect.get(window, "scene_frame")?.robots ?? [])
    .map(({ robot_id, carrier, loaded, cargoProgress }: {
      robot_id: string; carrier: boolean; loaded: boolean; cargoProgress: number;
    }) => [robot_id, { carrier, loaded, cargoProgress }])));
  const loaded = { carrier: true, loaded: true, cargoProgress: 1 };
  const empty = { carrier: true, loaded: false, cargoProgress: 0 };
  await expect.poll(cargo).toEqual({ robot_alpha: loaded, robot_beta: empty });
  socket.send(JSON.stringify({ ...fixture, sequence: fixture.sequence + 1,
    robots: [{ ...valid, loaded: true, telemetry: "STALE" }, { ...invalid, loaded: true }] }));
  await expect.poll(cargo).toEqual({ robot_alpha: empty, robot_beta: loaded });
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "scene_loading_carton"))).toBe(true);
  socket.send(JSON.stringify({ ...fixture, sequence: fixture.sequence + 2,
    robots: [{ ...valid, loaded: true, telemetry: "STALE" }, { ...invalid, loaded: false }] }));
  await expect.poll(cargo).toEqual({ robot_alpha: empty, robot_beta: empty });
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "scene_unloading_carton"))).toBe(true);
});

test("loads and unloads one carton between rack shelves and the carrier", async ({ page }) => {
  await trace(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => window.addEventListener("fleet-visualizer:frame", event => {
    for (const crate of (event as CustomEvent).detail.stationCargo ?? []) {
      if (crate.progress > 0 && crate.progress < 1) Reflect.set(window, "cargo_" + crate.mode, true);
    }
  }));

  const { staticWarehouse } = await import("../src/scene/warehouseProfile.generated");
  const layout = warehouseLayoutSchema.parse(staticWarehouse.layout);
  function transfer(id: string) {
    const point = layout.transfer_points.find(point => point.id === id)!;
    return { ...point.pose, frame_id: fixture.map_frame };
  }
  const pickup = transfer("pick_B2");
  const dropoff = transfer("pick_A2");
  const shipping = transfer("delivery-01");
  const pickupRack = layout.racks.find(rack => rack.id === "rack_B2")!;
  const dropoffRack = layout.racks.find(rack => rack.id === "rack_A2")!;
  const scale = robotVisualScale * (layout.robot_chassis_scale ?? 1);
  const cartonHalfHeight = cartonHeight * scale / 2;
  const task = { ...fixture.tasks[0], status: "EXECUTING" as const, assigned_robot_id: valid.robot_id, pickup, dropoff };
  const robot = { ...valid, state: "EXECUTING_TASK" as const, active_task_id: task.task_id };
  let displayedRobot: Robot = { ...robot, loaded: false, cargo_phase: "MOVING_TO_PICKUP" };
  let displayedTask: Fleet["tasks"][number] = task;
  let serviceDelivery: Fleet["tasks"][number] | undefined;
  let publish!: () => void;
  let arrivedAtDropoff = false;
  await feed(page, socket => {
    const tf = telemetry(socket);
    tf.connect();
    let sequence = fixture.sequence;
    let stamp = 1_000_000_000;
    publish = () => {
      socket.send(JSON.stringify({ ...fixture, sequence: ++sequence, robots: [displayedRobot, invalid],
        tasks: serviceDelivery ? [displayedTask, serviceDelivery] : [displayedTask] }));
      stamp += 100_000_000;
      const point = arrivedAtDropoff ? dropoff : pickup;
      tf.sample(valid.robot_id, point.x, point.y, stamp);
      tf.sample(invalid.robot_id, 2, -1, stamp);
    };
    publish();
    const timer = setInterval(publish, 200);
    socket.onClose(() => clearInterval(timer));
  });
  const station = () => page.evaluate(() => Reflect.get(window, "scene_frame")?.stationCargo);
  const localCartonVisible = () => page.evaluate(id => Reflect.get(window, "scene_frame")?.robots.find(
    (entry: { robot_id: string }) => entry.robot_id === id)?.cartonVisible, robot.robot_id);
  function expectOnRack(position: number[], rack: typeof pickupRack) {
    expect(position[0]).toBeGreaterThan(rack.bounds.x_min);
    expect(position[0]).toBeLessThan(rack.bounds.x_max);
    expect(-position[2]).toBeGreaterThan(rack.bounds.y_min);
    expect(-position[2]).toBeLessThan(rack.bounds.y_max);
    expect(position[1] - cartonHalfHeight).toBeCloseTo(rack.height * 0.34);
  }

  await page.goto("/?trace=1");
  await page.getByRole("button", { name: "Üstten", exact: true }).click();
  await expect.poll(station).toMatchObject([{ mode: "staged", rackId: pickupRack.id }]);
  const [staged] = await station();
  expectOnRack(staged.position, pickupRack);

  displayedRobot = { ...robot, loaded: false, cargo_phase: "LOADING" };
  publish();
  await expect.poll(station).toMatchObject([{ mode: "loading", shelf: staged.shelf, progress: 1 }]);
  const [loaded] = await station();
  expect(loaded.position[2]).toBeCloseTo(-pickup.y, 1);
  expect(loaded.position[1] - cartonHalfHeight).toBeCloseTo(carrierSurfaceY * scale);
  await expect.poll(localCartonVisible).toBe(false);
  expect(await page.evaluate(() => Reflect.get(window, "cargo_loading"))).toBe(true);

  displayedRobot = { ...robot, loaded: true, cargo_phase: "MOVING_TO_DROPOFF" };
  publish();
  await expect.poll(station).toEqual([]);
  await expect.poll(localCartonVisible).toBe(true);

  arrivedAtDropoff = true;
  displayedRobot = { ...robot, loaded: true, cargo_phase: "UNLOADING" };
  publish();
  await expect.poll(station).toMatchObject([{ mode: "unloading", progress: 1 }]);
  const [unloaded] = await station();
  expectOnRack(unloaded.position, dropoffRack);
  await expect.poll(localCartonVisible).toBe(false);
  expect(await page.evaluate(() => Reflect.get(window, "cargo_unloading"))).toBe(true);

  // The terminal result can be visible one snapshot before the Executor reports an empty carrier.
  displayedRobot = { ...robot, active_task_id: null, loaded: true, cargo_phase: "UNLOADED" };
  displayedTask = { ...task, status: "COMPLETED", finished_sim_ns: "2000000000" };
  publish();
  await expect.poll(station).toMatchObject([{ mode: "delivered", rackId: dropoffRack.id, position: unloaded.position }]);
  await expect.poll(localCartonVisible).toBe(false);

  displayedRobot = { ...valid, state: "IDLE", loaded: false, cargo_phase: null };
  publish();
  await expect.poll(station).toMatchObject([{ mode: "delivered", position: unloaded.position }]);
  await expect.poll(localCartonVisible).toBe(false);

  serviceDelivery = { ...displayedTask, task_id: "shipped-task", dropoff: shipping, finished_sim_ns: "1000000000" };
  publish();
  await expect.poll(station).toEqual(expect.arrayContaining([
    expect.objectContaining({ mode: "delivered", shelf: "delivery-01" }),
    expect.objectContaining({ mode: "delivered", rackId: dropoffRack.id }),
  ]));
  const serviceCrate = (await station()).find((crate: { shelf: string }) => crate.shelf === "delivery-01");
  expect(serviceCrate.position[1] - cartonHalfHeight).toBeCloseTo(0.37);
});

test("switches the side panel to the tasks tab with queue, running work, attention and robot results", async ({ page }) => {
  const { staticWarehouse } = await import("../src/scene/warehouseProfile.generated");
  await page.route("**/api/task-catalog", route => route.fulfill({ json: {
    layout: staticWarehouse.layout, enabled: true, profile_digest: staticWarehouse.profile_digest,
    backend_session_id: backend, source_session_id: producer,
  } }));
  const base = fixture.tasks[0];
  const tasks = [
    { ...base, task_id: "web-run", status: "EXECUTING", priority: "LOW" as const, assigned_robot_id: "robot_alpha", cancellable: true },
    { ...base, task_id: "web-wait", status: "QUEUED", priority: "MEDIUM" as const, assigned_robot_id: null },
    // The FM republishes a preempted task as QUEUED with its counter raised and assignment cleared.
    { ...base, task_id: "web-cut", status: "QUEUED", priority: "LOW" as const, assigned_robot_id: null, preemption_count: 2 },
    { ...base, task_id: "web-done", status: "COMPLETED", assigned_robot_id: "robot_alpha", created_sim_ns: "10000000000",
      first_assigned_sim_ns: "40000000000", assigned_sim_ns: "40000000000", finished_sim_ns: "292000000000" },
    // Finished later than web-done, so the history lists it first (newest finish on top, 5 Dec 2026).
    { ...base, task_id: "web-done-2", status: "COMPLETED", assigned_robot_id: "robot_beta", finished_sim_ns: "300000000000" },
    { ...base, task_id: "web-stop", status: "CANCELED", priority: "LOW" as const, assigned_robot_id: null },
    { ...base, task_id: "web-fail", status: "FAILED", assigned_robot_id: "robot_beta", failure_reason: "Nav2 goal aborted" },
  ];
  Object.assign(tasks[3], { start_energy_wh: 78.4, end_energy_wh: 75.2, start_soc_percent: 78, end_soc_percent: 71,
    planned_distance_m: 36, planned_transport_wh: 2.88 });
  const traced: string[] = [];
  await page.route("**/api/tasks/*/trace", route => {
    const id = decodeURIComponent(route.request().url().split("/").at(-2)!);
    traced.push(id);
    return id === "web-done" ? route.fulfill({ json: { task_id: id, robot_id: "robot_alpha", frame_id: "map",
      points: [[-4, 2, 0], [-2, 2, 0], [0, 1, 0], [2, 1, 1], [4, -1, 1], [6, -1, 1]], distance_m: 12.8, truncated: false } })
      : route.fulfill({ status: 503, json: { detail: "Route trace unavailable" } });
  });
  await feed(page, route => route.send(JSON.stringify({ ...fixture, robots: [{ ...valid, loaded: true }, invalid], tasks,
    task_counts: { total: 9, queued: 2, active: 1 } })));
  await page.goto("/");
  const tabs = page.getByRole("tablist", { name: "Panel sekmeleri" });
  await expect(tabs.getByRole("tab", { name: "Genel görünüm" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Aktif görevler" })).toBeVisible();
  // The overview also treats a requeued (PREEMPTED) task as waiting, not as a result.
  const overviewActive = page.getByRole("region", { name: "Aktif görevler" });
  await expect(overviewActive.getByTitle("web-cut · Kuyrukta")).toContainText("Kesildi, yeniden kuyrukta");
  await expect(overviewActive.locator(".task-counts")).toHaveText("12");
  await tabs.getByRole("tab", { name: "Görevler" }).click();
  await expect(page.getByRole("region", { name: "Aktif görevler" })).toHaveCount(0);
  const panel = page.getByRole("region", { name: "Görevler", exact: true });
  await expect(panel.getByRole("region", { name: /^Dikkat/ }).getByTitle("web-fail · Başarısız")).toBeVisible();
  const running = panel.getByRole("region", { name: /^Yürütülen/ });
  await expect(running.getByTitle("web-run · Yürütülüyor")).toContainText("Yüklü");
  // Load is a pill plus a pickup → dropoff track with the robot on the loaded half.
  await expect(running.getByTitle("web-run · Yürütülüyor").locator(".load-pill")).toHaveAttribute("data-loaded", "true");
  await expect(running.getByTitle("web-run · Yürütülüyor").locator(".journey")).toHaveAttribute("data-loaded", "true");
  await expect(running.getByRole("button", { name: "Görevi iptal et: web-run" })).toBeVisible();
  const queue = panel.getByRole("region", { name: /^Kuyruk/ });
  await expect(queue.getByRole("listitem")).toHaveCount(2);
  await expect(queue.getByTitle("web-cut · Kuyrukta")).toContainText("Kesildi (2), yeniden kuyrukta");
  await expect(queue.getByTitle("web-wait · Kuyrukta")).not.toContainText("Kesildi");
  const history = panel.getByRole("region", { name: /^Geçmiş/ });
  await expect(history.locator(".task-rows > li")).toHaveCount(4);
  expect(await history.locator(".task-rows > li").evaluateAll(rows => rows.map(row => row.getAttribute("title"))))
    .toEqual(["web-done-2 · Tamamlandı", "web-done · Tamamlandı", "web-stop · İptal edildi", "web-fail · Başarısız"]);
  const doneRow = history.getByTitle("web-done · Tamamlandı");
  await expect(doneRow.locator(".history-times")).toContainText("00:40");
  await expect(doneRow.locator(".history-times")).toContainText("04:52");
  await expect(doneRow.locator(".task-ago")).toHaveText("8 sn önce");
  await expect(doneRow.locator(".task-id")).toHaveCount(0);
  await expect(history.getByRole("list", { name: "Robot başına sonuçlar" }).getByRole("listitem")).toHaveText([/alpha\s*1\s*0/, /beta\s*1\s*1/]);
  await expect(history.getByTitle("web-stop · İptal edildi")).toContainText("Atanmadan kapandı");
  const timed = history.getByTitle("web-done · Tamamlandı").locator(".task-duration");
  await expect(timed).toHaveText("4 dk 12 sn");
  await expect(timed).toHaveAttribute("title", "Yürütme 4 dk 12 sn · Kuyrukta bekleme 30 sn · Toplam 4 dk 42 sn · ROS zamanı");
  await expect(history.getByTitle("web-done-2 · Tamamlandı").locator(".task-duration")).toHaveText("—");
  await history.getByRole("button", { name: "Tamamlanan" }).click();
  await expect(history.locator(".task-rows > li")).toHaveCount(2);
  await expect(panel.getByText("2 eski kayıt gösterilmiyor")).toBeVisible();
  const shots = process.env.C5_BROWSER_TEST_DIR ?? "/tmp/fleet-c5-browser-tests";
  await page.screenshot({ path: `${shots}/tasks-tab.png` });
  // Finished tasks open a detail in place of the lists; running and queued ones do not.
  await expect(running.locator(".task-open")).toHaveCount(0);
  await history.getByTitle("Ayrıntıyı aç: web-done", { exact: true }).click();
  const detail = panel.getByRole("article", { name: "done" });
  await expect(panel.getByRole("region", { name: /^Geçmiş/ })).toHaveCount(0);
  await expect(detail.getByRole("button", { name: "Geçmişe dön" })).toBeFocused();
  await expect(detail.getByRole("region", { name: "Süre" })).toContainText("4 dk 12 sn yürütme");
  await expect(detail.getByRole("region", { name: "Süre" })).toContainText("Bekleme 30 sn");
  const energy = detail.getByRole("region", { name: "Enerji" });
  await expect(energy).toContainText("3,2 Wh harcandı");
  await expect(energy).toContainText("SoC %78 → %71");
  await expect(energy).toContainText("Taşıma tahmini 2,9 Wh");
  await expect(energy).toContainText("Kalibrasyonsuz tahmin");
  const route = detail.getByRole("region", { name: "Rota" });
  await expect(route).toContainText("Planlanan 36 m");
  await expect(route).toContainText("Kat edilen 12,8 m");
  // Two legs: unloaded approach to pickup (dashed grey) and the loaded transport.
  const minimap = route.getByRole("img", { name: /izlediği 6 noktalık yol/ });
  await expect(minimap.locator(".leg")).toHaveCount(2);
  await expect(minimap.locator(".leg.unloaded")).toHaveAttribute("data-loaded", "false");
  await expect(minimap.locator(".leg.loaded")).toHaveAttribute("data-loaded", "true");
  await expect(minimap.locator(".rack").first()).toBeAttached();
  await expect(energy).toContainText("0,25 Wh/m");
  await page.screenshot({ path: `${shots}/task-detail.png` });
  await detail.getByRole("button", { name: "Geçmişe dön" }).click();
  await history.getByRole("button", { name: "Tümü" }).click();
  await panel.getByRole("region", { name: /^Geçmiş/ }).getByTitle("Ayrıntıyı aç: web-fail").click();
  await expect(panel.getByRole("article", { name: "fail" }).getByRole("note")).toContainText("Nav2 goal aborted");
  await expect(panel.getByRole("article", { name: "fail" }).getByRole("region", { name: "Rota" })).toContainText("Rota alınamadı");
  await panel.getByRole("button", { name: "Geçmişe dön" }).click();
  await panel.getByRole("region", { name: /^Geçmiş/ }).getByTitle("Ayrıntıyı aç: web-stop").click();
  const stopped = panel.getByRole("article", { name: "stop" });
  await expect(stopped).toContainText("Atanmadan iptal edildi");
  await expect(stopped.getByRole("region", { name: "Enerji" })).toHaveCount(0);
  // Running and never-assigned tasks never ask for a trace.
  expect([...new Set(traced)].sort()).toEqual(["web-done", "web-fail"]);
  await panel.getByRole("button", { name: "Geçmişe dön" }).click();
  await history.getByRole("button", { name: "Tamamlanan" }).click();
  // The form starts collapsed, closes on dismiss, and closes itself only after an accepted submission.
  const picker = panel.getByRole("form", { name: "Görev ata" });
  await expect(picker).toHaveCount(0);
  await panel.getByRole("button", { name: "Yeni görev" }).click();
  await expect(picker).toBeVisible();
  await page.screenshot({ path: `${shots}/tasks-tab-composer.png` });
  await panel.getByRole("button", { name: "Formu kapat" }).click();
  await expect(picker).toHaveCount(0);
  let accept = false;
  await page.route("**/api/tasks", route => accept
    ? route.fulfill({ status: 202, json: { task_id: "web-new", outcome: "ACCEPTED" } })
    : route.fulfill({ status: 409, json: { detail: "Reddedildi" } }));
  await panel.getByRole("button", { name: "Yeni görev" }).click();
  const chips = picker.locator(".picker-chip:not([disabled])");
  await chips.first().click();
  await picker.locator(".picker-chip:not([disabled]):not([aria-pressed='true'])").first().click();
  await picker.getByRole("button", { name: "Görevi gönder" }).click();
  await expect(picker.getByRole("status")).toContainText("Reddedildi");
  accept = true;
  await picker.getByRole("button", { name: "Görevi gönder" }).click();
  await expect(picker).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Yeni görev" })).toHaveAttribute("aria-expanded", "false");
  await tabs.getByRole("tab", { name: "Görevler" }).press("ArrowLeft");
  await expect(tabs.getByRole("tab", { name: "Genel görünüm" })).toBeFocused();
  await expect(page.getByRole("region", { name: "Aktif görevler" })).toBeVisible();
});

test("opens robots in the robots tab with their task results, from a tile or the scene", async ({ page }) => {
  const shots = process.env.C5_BROWSER_TEST_DIR ?? "/tmp/fleet-c5-browser-tests";
  const base = fixture.tasks[0];
  const tasks = [
    { ...base, task_id: "web-run", status: "EXECUTING", assigned_robot_id: "robot_alpha" },
    { ...base, task_id: "web-done", status: "COMPLETED", assigned_robot_id: "robot_alpha", created_sim_ns: "10000000000",
      first_assigned_sim_ns: "40000000000", assigned_sim_ns: "40000000000", finished_sim_ns: "292000000000",
      start_energy_wh: 78.4, end_energy_wh: 75.2 },
    { ...base, task_id: "web-old", status: "COMPLETED", assigned_robot_id: "robot_alpha", created_sim_ns: "1000000000",
      first_assigned_sim_ns: "2000000000", assigned_sim_ns: "2000000000", finished_sim_ns: "62000000000",
      start_energy_wh: 80, end_energy_wh: 79 },
    { ...base, task_id: "web-stop", status: "CANCELED", assigned_robot_id: "robot_alpha" },
    { ...base, task_id: "web-never", status: "CANCELED", assigned_robot_id: null },
    { ...base, task_id: "web-fail", status: "FAILED", assigned_robot_id: "robot_beta" },
  ];
  await feed(page, route => route.send(JSON.stringify({ ...fixture, robots: [{ ...valid, state: "EXECUTING_TASK", loaded: true }, invalid], tasks,
    task_counts: { total: 8, queued: 0, active: 1 } })));
  await page.goto("/");
  const tabs = page.getByRole("tablist", { name: "Panel sekmeleri" });
  await expect(tabs.getByRole("tab")).toHaveText(["", "", "", "", "", "", "", ""]);
  await expect(page.locator(".connection.connected")).toBeVisible();
  await tabs.getByRole("tab", { name: "Robotlar" }).click();
  const panel = page.getByRole("region", { name: "Robotlar", exact: true });
  const alpha = panel.getByRole("button", { name: "Robot seç: robot_alpha" });
  await expect(alpha.locator(".robot-counts")).toHaveText("Başarılı 2İptal 1Başarısız 0");
  await expect(alpha).toContainText("Yüklü");
  // On a task with live load the chip splits into state | load and the ring carries a box badge (5 Dec 2026).
  await expect(alpha.locator(".state-chip.split")).toHaveText("GörevdeYüklü");
  await expect(alpha.locator(".ring-load")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Robot seç: robot_beta" }).locator(".state-chip.split")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Robot seç: robot_beta" }).locator(".robot-counts"))
    .toHaveText("Başarılı 0İptal 0Başarısız 1");
  await expect(panel.getByText("Görev sayıları snapshot'taki 6 görevden; 2 eski kayıt dahil değil.")).toBeVisible();
  await page.screenshot({ path: `${shots}/robots-tab.png` });

  await alpha.click();
  const detail = panel.getByRole("article", { name: "robot_alpha" });
  await expect(detail.getByRole("meter", { name: "Batarya SoC" })).toHaveAttribute("aria-valuenow", "72.5");
  const score = detail.getByRole("region", { name: "Görev karnesi" });
  await expect(score.locator(".robot-score")).toHaveText("Başarılı2İptal1Başarısız0");
  // 252 s + 60 s of execution, 3.2 Wh + 1 Wh; the canceled record has no stamps, so totals say how many are covered.
  await expect(score).toContainText("5 dk 12 sn · 2/3 kayıtlı");
  await expect(score).toContainText("4,2 Wh · 2/3 ölçümlü");
  await expect(score).toContainText("2 dk 36 sn");
  await expect(detail.getByRole("region", { name: "Son görevler" }).getByRole("listitem")).toHaveText([
    /done.*4 dk 12 sn/, /old.*1 dk 00 sn/, /stop.*İptal edildi/]);
  await expect(detail.getByTestId("tf-status")).toHaveText("NO_DATA");
  // Collapsible sections start open (user request, 3 Dec 2026).
  await expect(detail.locator("details.measurement-details")).toHaveCount(2);
  for (const section of await detail.locator("details.measurement-details").all()) await expect(section).toHaveAttribute("open", "");
  await expect(detail.getByText("Son ürün pozu")).toBeVisible();
  await page.screenshot({ path: `${shots}/robot-detail.png` });

  // Back to the overview: the tile no longer opens an inline card; it returns here with the robot open.
  await tabs.getByRole("tab", { name: "Genel görünüm" }).click();
  await expect(page.locator(".robot-details")).toHaveCount(0);
  await page.getByRole("button", { name: "Robot seç: robot_beta" }).click();
  await expect(tabs.getByRole("tab", { name: "Robotlar" })).toHaveAttribute("aria-selected", "true");
  await expect(panel.getByRole("article", { name: "robot_beta" }).getByRole("region", { name: "Son görevler" }))
    .toContainText("fail");
  await page.getByRole("button", { name: "Robot listesine dön" }).click();
  await expect(panel.getByRole("button", { name: /^Robot seç:/ })).toHaveCount(2);
});

test("opens stations in the stations tab with ownership, charge and location, from the list or the strip", async ({ page }) => {
  const shots = process.env.C5_BROWSER_TEST_DIR ?? "/tmp/fleet-c5-browser-tests";
  const { staticWarehouse } = await import("../src/scene/warehouseProfile.generated");
  await page.route("**/api/task-catalog", route => route.fulfill({ json: {
    layout: staticWarehouse.layout, enabled: false, profile_digest: staticWarehouse.profile_digest,
    backend_session_id: backend, source_session_id: producer,
  } }));
  const dock = fixture.stations[0];
  const stations = [
    dock,
    { ...dock, station_id: "dock_free", pose: { ...pose, x: 3 }, state: "FREE" as const, reserved_by_robot_id: null,
      occupied_by_robot_id: null, charging: "NOT_CHARGING" as const, charging_robot_id: null },
    { ...dock, station_id: "park_1", station_type: "PARKING" as const, pose: { ...pose, x: -3 }, state: "RESERVED" as const,
      reserved_by_robot_id: "robot_beta", occupied_by_robot_id: null, charging: "NOT_APPLICABLE" as const, charging_robot_id: null },
    { ...dock, station_id: "wait_1", station_type: "SAFE_WAITING" as const, pose: { ...pose, x: 5 }, state: "BLOCKED" as const,
      reserved_by_robot_id: null, occupied_by_robot_id: "robot_beta", charging: "NOT_APPLICABLE" as const, charging_robot_id: null },
  ];
  await feed(page, route => route.send(JSON.stringify({ ...fixture, stations })));
  await page.goto("/");
  await expect(page.locator(".connection.connected")).toBeVisible();
  const tabs = page.getByRole("tablist", { name: "Panel sekmeleri" });
  await tabs.getByRole("tab", { name: "İstasyonlar" }).click();
  const panel = page.getByRole("region", { name: "İstasyonlar", exact: true });
  await expect(panel.locator(".side-heading")).toContainText("1/4");
  await expect(panel.getByLabel("İstasyon özeti").locator("dd")).toHaveText(["1/2", "0/1", "0/1"]);
  for (const [group, ids] of [["CHARGING", ["dock_test", "dock_free"]], ["PARKING", ["park_1"]], ["SAFE_WAITING", ["wait_1"]]] as const) {
    await expect(panel.locator(`section[aria-labelledby="stations-${group}"]`).getByRole("button", { name: /^İstasyon seç:/ }))
      .toHaveText(ids.map(id => new RegExp(`^${id}`)));
  }
  const charging = panel.getByRole("button", { name: "İstasyon seç: dock_test" });
  await expect(charging).toContainText("alpha%73");
  await expect(charging).toContainText("İşgal altında");
  await expect(panel.getByRole("button", { name: "İstasyon seç: wait_1" })).toContainText("Blokeli");
  await page.screenshot({ path: `${shots}/stations-tab.png` });

  await charging.click();
  const detail = panel.getByRole("article", { name: "dock_test" });
  await expect(detail.getByRole("meter", { name: "Şarj olan robotun SoC değeri" })).toHaveAttribute("aria-valuenow", "72.5");
  await expect(detail.getByRole("region", { name: "Şarj" })).toContainText("Kalan enerji 72,5 Wh");
  await expect(detail.getByRole("region", { name: "Şarj" })).toContainText("Şarj sırası Fleet Manager snapshot'ında yayınlanmıyor");
  await expect(detail.getByRole("region", { name: "Konum" })).toContainText("1, 1 m · map");
  await expect(detail.getByRole("img", { name: "Depo üstten görünüm; dock_test işaretli" }).locator(".station-other")).toHaveCount(3);
  await page.screenshot({ path: `${shots}/station-detail.png` });
  // A robot name opens that robot in the Robots tab.
  await detail.getByRole("region", { name: "Sahiplik" }).getByTitle("Robotlar sekmesinde aç: robot_alpha").first().click();
  await expect(tabs.getByRole("tab", { name: "Robotlar" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".robot-details").getByRole("heading", { name: "robot_alpha" })).toBeVisible();

  // The overview strip cell opens the station; parking has no charge section, blocked explains itself.
  await tabs.getByRole("tab", { name: "Genel görünüm" }).click();
  await page.getByRole("list", { name: "Güvenli bekleme istasyonları" }).getByRole("button").click();
  await expect(tabs.getByRole("tab", { name: "İstasyonlar" })).toHaveAttribute("aria-selected", "true");
  const blocked = panel.getByRole("article", { name: "wait_1" });
  await expect(blocked).toContainText("Blokeli istasyon operatör incelemesi gerektirir");
  await expect(blocked.getByRole("region", { name: "Şarj" })).toHaveCount(0);
  await page.getByRole("button", { name: "İstasyon listesine dön" }).click();
  await expect(panel.getByRole("button", { name: /^İstasyon seç:/ })).toHaveCount(4);

  // Preview-only draft: type and coordinates show on the minimap; nothing is sent anywhere.
  const posts: string[] = [];
  page.on("request", request => { if (request.method() !== "GET") posts.push(request.url()); });
  await panel.getByRole("button", { name: "Yeni istasyon" }).click();
  const draft = panel.locator(".station-draft");
  // Labels removed at the user's request; the form still has no save action.
  await expect(draft).not.toContainText("Taslak");
  await expect(draft.getByRole("button", { name: /kaydet|gönder/i })).toHaveCount(0);
  await expect(draft.getByRole("img")).toHaveCount(0);
  await draft.getByRole("radio", { name: "Park" }).click();
  await draft.getByLabel("Taslak istasyon x", { exact: true }).fill("4,5");
  await draft.getByLabel("Taslak istasyon y", { exact: true }).fill("abc");
  await expect(draft.getByRole("alert")).toHaveText(/Sayı değil: y/);
  await expect(draft.getByRole("img")).toHaveCount(0);
  await draft.getByLabel("Taslak istasyon y", { exact: true }).fill("-2");
  const map = draft.getByRole("img", { name: "Depo üstten görünüm; taslak park istasyonu 4,5, -2 m" });
  await expect(map.locator(".station-draft-mark")).toHaveAttribute("data-type", "parking");
  await expect(map.locator(".station-other")).toHaveCount(4);
  await page.screenshot({ path: `${shots}/station-draft.png` });
  const rack = staticWarehouse.layout.racks[0];
  await draft.getByLabel("Taslak istasyon x", { exact: true }).fill(String((rack.bounds.x_min + rack.bounds.x_max) / 2));
  await draft.getByLabel("Taslak istasyon y", { exact: true }).fill(String((rack.bounds.y_min + rack.bounds.y_max) / 2));
  await expect(draft.getByRole("status")).toHaveText(`Rafın üstünde: ${rack.id}.`);
  await draft.getByLabel("Taslak istasyon x", { exact: true }).fill(String(staticWarehouse.layout.bounds.x_max + 5));
  await expect(draft.getByRole("status")).toHaveText("Depo sınırı dışında.");
  await draft.getByRole("button", { name: "Taslağı kapat" }).click();
  await panel.getByRole("button", { name: "Yeni istasyon" }).click();
  await expect(draft.getByLabel("Taslak istasyon x", { exact: true })).toHaveValue("");
  expect(posts).toEqual([]);
});

test("shows link health, latency, snapshot size, simulation rate, robot sessions and a connection log in the system tab", async ({ page }) => {
  const shots = process.env.C5_BROWSER_TEST_DIR ?? "/tmp/fleet-c5-browser-tests";
  let healthCalls = 0;
  await page.route("**/api/health", route => { healthCalls++; return route.fulfill({ json: { schema_version: 1, backend_session_id: backend, source: "LIVE" } }); });
  let socket!: WebSocketRoute;
  let sequence = fixture.sequence;
  let sim = 1_000_000_000n;
  let locked = false;
  const send = (skip = 0) => {
    sequence += 1 + skip;
    sim += 125_000_000n; // 0.125 s of ROS time per 0.25 s of wall time: about 0.5x real time
    const stamp = String(sim);
    socket.send(JSON.stringify({ ...fixture, sequence, generated_at_utc: new Date().toISOString(),
      robots: [{ ...valid, status_sim_ns: stamp }, locked ? { ...invalid, telemetry: "BLOCKED", status_sim_ns: stamp } : { ...invalid, status_sim_ns: stamp }] }));
  };
  await feed(page, route => { socket = route; });
  await page.goto("/");
  await expect.poll(() => !!socket).toBe(true);
  send();
  const timer = setInterval(() => send(), 250);
  try {
    const tabs = page.getByRole("tablist", { name: "Panel sekmeleri" });
    await tabs.getByRole("tab", { name: "Sistem" }).click();
    const panel = page.getByRole("region", { name: "Sistem", exact: true });
    await expect(panel.getByRole("region", { name: "Panel bağlantısı" })).toContainText("Bağlı");
    await expect(panel.getByTestId("rtt")).toHaveText(/^\d+ ms$/);
    expect(healthCalls).toBeGreaterThan(0);
    await expect(panel.getByTestId("snapshot-size")).toHaveText(/^\d+ KB$/);
    await expect(panel.getByRole("region", { name: "Görüntü boyutu" })).toContainText("Görevler 1 / 100 satır");
    await expect.poll(async () => Number((await panel.getByTestId("rtf").textContent())!.replace("×", "").replace(",", ".")))
      .toBeCloseTo(.5, 1);
    await expect(panel.locator('.system-robots tr[data-robot-id="robot_alpha"]')).toContainText("doğrulandı");
    // A skipped sequence is counted; a publisher session change on one robot locks it and is logged.
    send(2);
    await expect(panel.getByTestId("skipped")).toHaveText("2");
    locked = true;
    await expect(panel.locator('.system-robots tr[data-robot-id="robot_beta"]')).toContainText("kilitli");
    await expect(panel.getByText("Oturumu değişen robota yeni atama yapılmaz", { exact: false })).toBeVisible();
    socket.send('{"type":"product_unavailable"}');
    const log = panel.getByRole("region", { name: "Bağlantı olayları" }).getByRole("listitem");
    await expect(log.first()).toContainText(/Ürün verisi kesildi|Ürün verisi geri geldi/);
    await expect(log.filter({ hasText: "robot_beta yayıncı oturumu değişti; atama kilitli" })).toHaveCount(1);
    await expect(log.filter({ hasText: "Ürün verisi kesildi" })).toHaveCount(1);
    // The socket stayed open: data came back, it was not a reconnect.
    await expect(log.filter({ hasText: /Ürün verisi geri geldi · \d+,\d sn kopukluk/ })).toHaveCount(1);
    await expect(panel.getByRole("region", { name: "Panel bağlantısı" })).toContainText("0 yeniden bağlanma");
    await expect(log.last()).toContainText("Panel bağlandı · backend c98d…6049");
    await expect(log.filter({ hasText: "geri geldi" })).not.toContainText("backend");
    // A closed socket is a real reconnect: counted, logged with its outage.
    await socket.close();
    await expect(panel.getByRole("region", { name: "Panel bağlantısı" })).toContainText("1 yeniden bağlanma");
    await expect(log.filter({ hasText: "Bağlantı kapandı" })).toHaveCount(1);
    await expect(log.filter({ hasText: /Yeniden bağlandı · \d+,\d sn kopukluk/ })).toHaveCount(1);
    await expect(panel.locator(".system-health")).toContainText("uyarı");
    await page.screenshot({ path: `${shots}/system-tab.png` });
  } finally {
    clearInterval(timer);
  }
});

function rosStatusFixture() {
  const topics = (ns: string, statusHz: number | null) => [
    { name: `${ns}/robot_status`, type: "fleet_interfaces/msg/RobotStatus", light: true, publishers: 1, hz: statusHz, last_age_sec: 0.1, expected_hz: 5 },
    { name: `${ns}/battery_state`, type: "fleet_interfaces/msg/BatteryState", light: true, publishers: 1, hz: 1.0, last_age_sec: 0.4, expected_hz: null },
    { name: `${ns}/amcl_pose`, type: "geometry_msgs/msg/PoseWithCovarianceStamped", light: true, publishers: 1, hz: null, last_age_sec: null, expected_hz: null },
    { name: `${ns}/odom`, type: "nav_msgs/msg/Odometry", light: false, publishers: 1, hz: null, last_age_sec: null, expected_hz: null },
    { name: `${ns}/scan`, type: "sensor_msgs/msg/LaserScan", light: false, publishers: 1, hz: null, last_age_sec: null, expected_hz: null },
    { name: `${ns}/plan`, type: "nav_msgs/msg/Path", light: false, publishers: 0, hz: null, last_age_sec: null, expected_hz: null },
  ];
  const robot = (id: string, navigator: string, statusHz: number | null, odomEdge: number | null) => ({
    robot_id: id, namespace: `/${id}`, managers: { localization: true, navigation: true },
    lifecycle: [
      { node: `/${id}/map_server`, manager: "localization", state: "active" },
      { node: `/${id}/amcl`, manager: "localization", state: "active" },
      { node: `/${id}/bt_navigator`, manager: "navigation", state: navigator },
    ],
    actions: [
      { name: `/${id}/execute_task`, type: "fleet_interfaces/action/ExecuteTask", servers: [`/${id}/executor_${id}`], active_goals: ["a1"] },
      { name: `/${id}/navigate_to_pose`, type: "nav2_msgs/action/NavigateToPose", servers: [`/${id}/bt_navigator`], active_goals: [] },
    ],
    battery_publishers: [`/${id}/battery_simulator`], status_publishers: [`/${id}/executor_${id}`],
    topics: topics(`/${id}`, statusHz),
    tf: { frames: { map: "map", odom: `${id}/odom`, base: `${id}/base_footprint` }, chain: [
      { parent: "map", child: `${id}/odom`, static: false, age_sec: 0.04 },
      { parent: `${id}/odom`, child: `${id}/base_footprint`, static: false, age_sec: odomEdge },
    ] },
  });
  return {
    schema_version: 1, monitor_session_id: "m1", generated_at_utc: new Date().toISOString(), measuring: true,
    sim_time_ns: "612400000000", node_count: 31,
    common: { fleet_manager: "/fleet_manager", clock_publishers: ["/ros_gz_bridge"], topics: [
      { name: "/clock", type: "rosgraph_msgs/msg/Clock", light: false, publishers: 1, hz: null, last_age_sec: null, expected_hz: null }] },
    robots: [robot("robot_alpha", "active", 5.0, 0.01), robot("robot_beta", "inactive", 3.1, null)],
  };
}

test("shows the read-only ROS graph and streams one allowlisted topic only while its viewer is open", async ({ page }) => {
  const shots = process.env.C5_BROWSER_TEST_DIR ?? "/tmp/fleet-c5-browser-tests";
  let available = false;
  await page.route("**/api/ros", route => available ? route.fulfill({ json: rosStatusFixture() })
    : route.fulfill({ status: 503, json: { detail: "ROS monitor unavailable" } }));
  const writes: string[] = [];
  page.on("request", request => { if (request.method() !== "GET") writes.push(`${request.method()} ${request.url()}`); });
  const echoes: { url: string; socket: WebSocketRoute; closed: boolean; received: string[] }[] = [];
  await page.routeWebSocket("**/ws/ros/echo**", socket => {
    const entry = { url: socket.url(), socket, closed: false, received: [] as string[] };
    echoes.push(entry);
    socket.onMessage(message => { entry.received.push(String(message)); });
    socket.onClose(() => { entry.closed = true; });
    const name = new URL(socket.url()).searchParams.get("topic");
    socket.send(JSON.stringify({ type: "meta", topic: name, msg_type: "fleet_interfaces/msg/RobotStatus", period_sec: 0.5, max_bytes: 4096 }));
  });
  let socket!: WebSocketRoute;
  await feed(page, route => { socket = route; });
  await page.goto("/");
  await expect.poll(() => !!socket).toBe(true);
  socket.send(JSON.stringify(fixture));
  const tabs = page.getByRole("tablist", { name: "Panel sekmeleri" });
  await tabs.getByRole("tab", { name: "ROS" }).click();
  const panel = page.getByRole("region", { name: "ROS", exact: true });
  await expect(panel.getByText("ROS gözlemi kapalı")).toBeVisible();
  available = true;
  await expect(panel.getByRole("region", { name: "Ortak" })).toContainText("fleet_manager");
  await expect(panel.getByRole("region", { name: "Ortak" })).toContainText("1 yayıncı");
  await expect(panel.getByTestId("ros-clock")).toHaveText("612,4 sn");
  // robot_beta: bt_navigator inactive, missing odom → base edge and a robot_status rate outside 5 Hz ± 20 %.
  await expect(panel.locator(".system-health")).toHaveText(/^3 sorun · \d+ sn önce$/);
  const chips = panel.getByRole("radiogroup", { name: "ROS robotu" });
  await expect(chips.getByRole("radio", { name: "alpha" })).toHaveAttribute("aria-checked", "true");
  await expect(chips.getByRole("radio", { name: /beta/ })).toContainText("");
  await expect(chips.getByLabel("3 sorun")).toBeVisible();
  const lifecycle = panel.getByRole("region", { name: "Nav2 yaşam döngüsü" });
  await expect(lifecycle.getByRole("listitem")).toHaveCount(3);
  await expect(panel.getByRole("region", { name: "Action sunucuları" })).toContainText("hazır · 1 hedef");
  await expect(panel.getByRole("region", { name: "Action sunucuları" })).toContainText("hazır · boşta");
  const topicsRegion = panel.getByRole("region", { name: "Topic'ler" });
  await expect(topicsRegion.getByRole("button", { name: "Canlı veri: /robot_alpha/robot_status" })).toContainText("5 Hz");
  await expect(topicsRegion.getByRole("button", { name: "Canlı veri: /robot_alpha/odom" })).toContainText("1 yayıncı");
  await expect(topicsRegion.getByRole("button", { name: "Canlı veri: /robot_alpha/plan" })).toContainText("yayıncı yok");
  await expect(topicsRegion.getByRole("button", { name: "Canlı veri: /robot_alpha/amcl_pose" })).toContainText("ölçülüyor");
  await expect(panel.getByTestId("tf-chain")).toHaveText("map→ 0,04 sn →robot_alpha/odom→ 0,01 sn →robot_alpha/base_footprint");
  expect(echoes).toHaveLength(0);

  // Opening one topic keeps exactly one echo channel open for that config-listed name (dev StrictMode may open and drop one first).
  const open = () => echoes.filter(echo => !echo.closed);
  const live = () => open()[0];
  await topicsRegion.getByRole("button", { name: "Canlı veri: /robot_alpha/robot_status" }).click();
  await expect.poll(() => open().length).toBe(1);
  expect(new URL(live().url).pathname).toBe("/ws/ros/echo");
  expect(new URL(live().url).searchParams.get("topic")).toBe("/robot_alpha/robot_status");
  const viewer = page.getByRole("region", { name: "Canlı veri: /robot_alpha/robot_status" });
  await expect(viewer.getByTestId("echo-state")).toHaveText("canlı");
  await expect(viewer).toContainText("fleet_interfaces/msg/RobotStatus");
  const first = live();
  const message = (seq: number, skipped = 0) => first.socket.send(JSON.stringify({ type: "message", received: seq, skipped,
    received_at_utc: new Date().toISOString(), truncated: false, oversize: false,
    data: { robot_id: "robot_alpha", status_seq: seq, pose: { x: 12.41, y: 6.07 }, ranges: [1, 2, "…(+30)"] } }));
  message(7, 3);
  await expect(viewer.getByTestId("echo-body")).toContainText("status_seq: 7");
  await expect(viewer.getByTestId("echo-body")).toContainText("pose:\n  x: 12.41\n  y: 6.07");
  await expect(viewer.getByTestId("echo-body")).toContainText("ranges: [1, 2, …(+30)]");
  await expect(viewer).toContainText("en çok 2/sn · 3 atlandı");
  message(8);
  await expect(viewer.getByTestId("echo-body")).toContainText("status_seq: 8");
  await viewer.getByRole("button", { name: "Önceki mesaj" }).click();
  await expect(viewer.getByTestId("echo-body")).toContainText("status_seq: 7");
  await viewer.getByRole("button", { name: "Duraklat" }).click();
  await expect(viewer.getByTestId("echo-state")).toHaveText("duraklatıldı");
  message(9);
  await expect(viewer.getByRole("button", { name: /^Mesaj \d+$/ })).toHaveCount(2);
  await viewer.getByRole("button", { name: "Sürdür" }).click();
  message(10);
  await expect(viewer.getByTestId("echo-body")).toContainText("status_seq: 10");
  await page.screenshot({ path: `${shots}/ros-tab.png` });
  // Interaction keeps the view alive with a keepalive; nothing else is ever sent upstream.
  await viewer.getByTestId("echo-body").click();
  await expect.poll(() => first.received).toEqual(['{"type":"keepalive"}']);
  expect(echoes.flatMap(echo => echo.received).every(text => text === '{"type":"keepalive"}')).toBe(true);

  // Closing releases the channel; another robot closes it too; leaving the tab closes the last one.
  await viewer.getByRole("button", { name: "Canlı veriyi kapat" }).click();
  await expect.poll(() => open().length).toBe(0);
  await topicsRegion.getByRole("button", { name: "Canlı veri: /robot_alpha/battery_state" }).click();
  await expect.poll(() => open().length).toBe(1);
  expect(new URL(live().url).searchParams.get("topic")).toBe("/robot_alpha/battery_state");
  await chips.getByRole("radio", { name: /beta/ }).click();
  await expect.poll(() => open().length).toBe(0);
  await expect(lifecycle).toContainText("inactive");
  await expect(panel.getByTestId("tf-chain")).toContainText("→ yok →");
  await topicsRegion.getByRole("button", { name: "Canlı veri: /robot_beta/scan" }).click();
  await expect.poll(() => open().length).toBe(1);
  await tabs.getByRole("tab", { name: "Sistem" }).click();
  await expect.poll(() => open().length).toBe(0);
  expect(writes).toEqual([]);
});

test("keeps browser-only settings for theme, density, motion, scene layers and startup, and resets them", async ({ page }) => {
  const shots = process.env.C5_BROWSER_TEST_DIR ?? "/tmp/fleet-c5-browser-tests";
  await page.route("**/api/ros", route => route.fulfill({ status: 404, json: { detail: "Not Found" } }));
  await page.route("**/api/sim/batteries", route => route.fulfill({ status: 401, json: { detail: "Unauthorized" } }));
  const writes: string[] = [];
  page.on("request", request => { if (request.method() !== "GET") writes.push(`${request.method()} ${request.url()}`); });
  let socket!: WebSocketRoute;
  await feed(page, route => { socket = route; route.send(JSON.stringify(fixture)); });
  // A stored value from another schema is ignored, not half-applied.
  await page.addInitScript(() => { if (!sessionStorage.getItem("seeded")) {
    sessionStorage.setItem("seeded", "1"); localStorage.setItem("fleet-c5-settings", JSON.stringify({ version: 9, theme: "neon" })); } });
  await page.goto("/");
  await expect.poll(() => !!socket).toBe(true);
  const root = page.locator("html");
  const tabs = page.getByRole("tablist", { name: "Panel sekmeleri" });
  await expect(tabs.getByRole("tab", { name: "Genel görünüm" })).toHaveAttribute("aria-selected", "true");
  await tabs.getByRole("tab", { name: "Ayarlar" }).click();
  const panel = page.getByRole("region", { name: "Ayarlar", exact: true });
  const language = panel.getByRole("radiogroup", { name: "Arayüz dili" });
  await expect(language.getByRole("radio", { name: "Türkçe" })).toHaveAttribute("aria-checked", "true");
  await expect(language.getByRole("radio", { name: "English" })).toBeEnabled();
  await expect(root).toHaveAttribute("lang", "tr");
  await expect(panel.getByRole("radiogroup", { name: "Tema" }).getByRole("radio", { name: "Sistem" })).toHaveAttribute("aria-checked", "true");

  const about = panel.getByRole("region", { name: "Hakkında" });
  await expect(about).toContainText(/Arayüz0\.1\.0 · \S+/);
  await expect(about).toContainText("Backend oturumuc98d…6049");
  await expect(about).toContainText("Şemav1");
  await expect(about).toContainText("Görev girişikapalı");
  await expect(about).toContainText("ROS gözlemikapalı");
  await expect(about).toContainText("Batarya kontrolleriaçık");
  await expect(about).toContainText("512 KB · 2,2 sn · 2/sn");

  await panel.getByRole("radiogroup", { name: "Tema" }).getByRole("radio", { name: "Açık" }).click();
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.screenshot({ path: `${shots}/settings-tab-light.png` });
  await panel.getByRole("radiogroup", { name: "Tema" }).getByRole("radio", { name: "Koyu" }).click();
  await expect(root).toHaveAttribute("data-theme", "dark");
  expect(await page.evaluate(() => getComputedStyle(document.querySelector(".card")!).backgroundColor)).not.toBe("rgb(255, 255, 255)");
  await page.screenshot({ path: `${shots}/settings-tab-dark.png` });
  await panel.getByRole("radiogroup", { name: "Yoğunluk" }).getByRole("radio", { name: "Sıkı" }).click();
  await expect(root).toHaveAttribute("data-density", "compact");
  await panel.getByRole("switch", { name: "Hareketi azalt" }).check();
  await expect(root).toHaveAttribute("data-motion", "reduce");

  // Scene preferences apply to the open scene; the footer keeps its own temporary switches.
  await panel.getByRole("switch", { name: "Robot etiketleri" }).uncheck();
  await expect(page.locator(".scene-viewport")).toHaveAttribute("data-labels", "off");
  await panel.getByRole("switch", { name: "Nav2 planları" }).uncheck();
  await expect(page.getByRole("checkbox", { name: /Gözlemlenen Nav2 planı/ })).not.toBeChecked();
  await panel.getByRole("switch", { name: "Costmap" }).check();
  await expect(page.getByRole("checkbox", { name: "Costmap katmanı" })).toBeChecked();
  await panel.getByRole("switch", { name: "Düşük güç modu" }).check();
  await expect(page.getByRole("checkbox", { name: "Düşük kalite" })).toBeChecked();

  await panel.getByRole("radiogroup", { name: "Açılış sekmesi" }).getByRole("radio", { name: "Görevler" }).click();
  await panel.getByRole("switch", { name: "Yeni görev alanı açık başlasın" }).check();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("fleet-c5-settings")!));
  expect(stored).toMatchObject({ version: 1, language: "tr", theme: "dark", density: "compact", reduceMotion: true, startTab: "tasks",
    composerOpen: true, scene: { labels: false, plans: false, costmap: true, lowPower: true, trails: true, follow: false } });

  // A reload opens where the settings say, with the saved scene layers.
  await page.reload();
  await expect(tabs.getByRole("tab", { name: "Görevler" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: "Formu kapat" })).toBeVisible();
  await expect(root).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("checkbox", { name: "Costmap katmanı" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /Gözlemlenen Nav2 planı/ })).not.toBeChecked();
  await page.screenshot({ path: `${shots}/settings-dark-tasks.png` });

  await tabs.getByRole("tab", { name: "Ayarlar" }).click();
  await panel.getByRole("button", { name: "Sıfırla" }).click();
  await expect(root).not.toHaveAttribute("data-motion", "reduce");
  await expect(root).toHaveAttribute("data-density", "comfortable");
  expect(await page.evaluate(() => localStorage.getItem("fleet-c5-settings"))).toBeNull();
  await expect(panel.getByRole("switch", { name: "Robot etiketleri" })).toBeChecked();
  await expect(page.locator(".scene-viewport")).not.toHaveAttribute("data-labels", "off");
  expect(writes).toEqual([]);
});

test("switches the whole panel to English with English number formats, keeps it across reload and switches back", async ({ page }) => {
  const shots = process.env.C5_BROWSER_TEST_DIR ?? "/tmp/fleet-c5-browser-tests";
  await page.route("**/api/ros", route => route.fulfill({ status: 404, json: { detail: "Not Found" } }));
  await page.route("**/api/sim/batteries", route => route.fulfill({ status: 401, json: { detail: "Unauthorized" } }));
  const writes: string[] = [];
  page.on("request", request => { if (request.method() !== "GET") writes.push(`${request.method()} ${request.url()}`); });
  let socket!: WebSocketRoute;
  await feed(page, route => { socket = route; route.send(JSON.stringify(fixture)); });
  await page.goto("/");
  await expect.poll(() => !!socket).toBe(true);
  const root = page.locator("html");
  // Turkish by default: decimal comma and the percent sign first.
  await page.getByRole("tablist", { name: "Panel sekmeleri" }).getByRole("tab", { name: "Sistem" }).click();
  await expect(page.getByRole("region", { name: "Görüntü boyutu" })).toContainText(/\/ 512 KB%\d+/);
  await page.getByRole("tablist", { name: "Panel sekmeleri" }).getByRole("tab", { name: "Ayarlar" }).click();
  await page.getByRole("radiogroup", { name: "Arayüz dili" }).getByRole("radio", { name: "English" }).click();

  // The switch applies at once, without a reload.
  await expect(root).toHaveAttribute("lang", "en");
  const tabs = page.getByRole("tablist", { name: "Panel tabs" });
  for (const name of ["Overview", "Tasks", "Robots", "Stations", "System", "ROS", "Setup", "Settings"]) await expect(tabs.getByRole("tab", { name })).toBeVisible();
  const panel = page.getByRole("region", { name: "Settings", exact: true });
  await expect(panel.getByRole("radiogroup", { name: "Interface language" }).getByRole("radio", { name: "English" })).toHaveAttribute("aria-checked", "true");
  for (const name of ["Language", "Appearance", "3D scene", "Startup", "About"]) await expect(panel.getByRole("region", { name })).toBeVisible();
  const about = panel.getByRole("region", { name: "About" });
  await expect(about).toContainText("Task ingressoff");
  await expect(about).toContainText("512 KB · 2.2 s · 2/s");
  await page.screenshot({ path: `${shots}/settings-english.png` });

  await tabs.getByRole("tab", { name: "Robots" }).click();
  await expect(page.getByRole("heading", { name: "Robots", level: 2 })).toBeVisible();
  await tabs.getByRole("tab", { name: "Tasks" }).click();
  await expect(page.getByRole("button", { name: "New task" })).toBeVisible();
  await tabs.getByRole("tab", { name: "Stations" }).click();
  await expect(page.getByRole("heading", { name: "Stations", level: 2 })).toBeVisible();
  await tabs.getByRole("tab", { name: "System" }).click();
  await expect(page.getByRole("region", { name: "Panel link" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Snapshot size" })).toContainText(/\/ 512 KB\d+%/);
  await page.screenshot({ path: `${shots}/system-english.png` });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("fleet-c5-settings")!).language)).toBe("en");

  await page.reload();
  await expect(root).toHaveAttribute("lang", "en");
  await page.getByRole("tablist", { name: "Panel tabs" }).getByRole("tab", { name: "Settings" }).click();
  await panel.getByRole("radiogroup", { name: "Interface language" }).getByRole("radio", { name: "Türkçe" }).click();
  await expect(root).toHaveAttribute("lang", "tr");
  await expect(page.getByRole("tablist", { name: "Panel sekmeleri" }).getByRole("tab", { name: "Ayarlar" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Hakkında" })).toContainText("512 KB · 2,2 sn · 2/sn");
  expect(writes).toEqual([]);
});

test("drafts a robot from a URDF and a map by drawing or upload, entirely in the browser", async ({ page }) => {
  const shots = process.env.C5_BROWSER_TEST_DIR ?? "/tmp/fleet-c5-browser-tests";
  const writes: string[] = [];
  page.on("request", request => { if (request.method() !== "GET") writes.push(`${request.method()} ${request.url()}`); });
  let socket!: WebSocketRoute;
  await feed(page, route => { socket = route; route.send(JSON.stringify(fixture)); });
  await page.goto("/");
  await expect.poll(() => !!socket).toBe(true);
  await page.getByRole("tablist", { name: "Panel sekmeleri" }).getByRole("tab", { name: "Kurulum" }).click();
  const panel = page.getByRole("region", { name: "Kurulum", exact: true });
  await expect(panel.getByText("önizleme · gönderilmez")).toBeVisible();

  // Robot: the URDF fills model and footprint; checks gate the draft.
  await expect(panel.getByLabel("Robot ID")).toHaveValue("robot_delta");
  await expect(panel.getByLabel("Namespace")).toHaveValue("/robot_delta");
  const add = panel.getByRole("button", { name: "Taslağa ekle" });
  await expect(add).toBeDisabled();
  await expect(panel.getByText("Robot tanımı yüklenmedi")).toBeVisible();
  await panel.getByLabel("Robot tanımı dosyası").setInputFiles({ name: "broken.urdf", mimeType: "application/xml", buffer: Buffer.from("<robot><link") });
  await expect(panel.getByRole("alert")).toHaveText("XML okunamadı.");
  const urdf = `<?xml version="1.0"?><robot name="custom_amr">
    <link name="base_footprint"/><link name="base_link"><collision><geometry><cylinder radius="0.21" length="0.2"/></geometry></collision></link>
    <link name="wheel_left"/><joint name="base_joint" type="fixed"><parent link="base_footprint"/><child link="base_link"/></joint>
    <joint name="wheel_left_joint" type="continuous"><parent link="base_link"/><child link="wheel_left"/></joint></robot>`;
  await panel.getByLabel("Robot tanımı dosyası").setInputFiles({ name: "custom_amr.urdf", mimeType: "application/xml", buffer: Buffer.from(urdf) });
  await expect(panel.getByText("3 link · 2 joint · kök base_footprint")).toBeVisible();
  await expect(panel.getByLabel("Model")).toHaveValue("custom_amr");
  await expect(panel.getByLabel(/Ayak izi yarıçapı/)).toHaveValue("0,21");
  await panel.getByLabel("Başlangıç x", { exact: true }).fill("0,4");
  await panel.getByLabel("Başlangıç y", { exact: true }).fill("−7,8");
  await panel.getByLabel("Batarya kapasitesi").fill("90");
  await expect(panel.getByRole("img", { name: /taslak robot robot_delta 0,4, -7,8 m/ })).toBeVisible();
  await expect(panel.getByText("Depo sınırları içinde")).toBeVisible();
  await panel.getByRole("button", { name: "YAML" }).click();
  await expect(panel.getByLabel("YAML önizlemesi")).toContainText("model: custom_amr");
  await expect(panel.getByLabel("YAML önizlemesi")).toContainText("footprint_radius: 0.210");
  await page.screenshot({ path: `${shots}/setup-robot.png` });
  await expect(add).toBeEnabled();
  await add.click();
  const drafts = panel.getByRole("region", { name: "Taslak robotlar" });
  await expect(drafts.getByRole("listitem")).toHaveCount(1);
  await expect(drafts).toContainText("robot_delta");
  await expect(panel.getByLabel("Robot ID")).toHaveValue("robot_epsilon");
  // A taken ID blocks the draft.
  await panel.getByLabel("Robot ID").fill("robot_alpha");
  await expect(panel.getByText("Bu ID filoda veya taslakta var")).toBeVisible();

  // Map, draw: painting changes the marker count in the output.
  await panel.getByRole("radiogroup", { name: "Kurulum görünümü" }).getByRole("radio", { name: "Harita" }).click();
  await expect(panel.getByTestId("map-yaml")).toContainText("image: depo_yeni.pgm");
  await expect(panel.getByTestId("map-yaml")).toContainText("origin: [-15, -9, 0]");
  await panel.getByRole("radiogroup", { name: "Çizim aracı" }).getByRole("radio", { name: "Şarj" }).click();
  const canvas = panel.getByTestId("draw-canvas");
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + box.height - 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + box.height - 10, { steps: 6 });
  await page.mouse.up();
  await expect(panel.getByTestId("map-yaml")).toContainText(/# markers: charging [1-9]\d*, parking 0, transfer 0/);
  await panel.getByRole("button", { name: "Taslak kaydet" }).click();
  await expect(panel.getByRole("region", { name: "Taslak haritalar" }).getByRole("listitem")).toHaveCount(1);
  await page.screenshot({ path: `${shots}/setup-map-draw.png` });

  // Map, upload: a binary PGM plus its YAML; markers sit on the locked map.
  await panel.getByRole("radiogroup", { name: "Harita kaynağı" }).getByRole("radio", { name: "Yükle" }).click();
  const width = 40, height = 20;
  const pixels = Buffer.alloc(width * height, 254);
  for (let x = 0; x < width; x++) { pixels[x] = 0; pixels[(height - 1) * width + x] = 0; }
  const pgm = Buffer.concat([Buffer.from(`P5\n# test\n${width} ${height}\n255\n`), pixels]);
  const yaml = "image: hall.pgm\nresolution: 0.25\norigin: [-5.0, -2.5, 0.0]\noccupied_thresh: 0.65\nfree_thresh: 0.196\nnegate: 0\n";
  await panel.getByLabel("Harita dosyaları").setInputFiles([
    { name: "hall.pgm", mimeType: "image/x-portable-graymap", buffer: pgm },
    { name: "hall.yaml", mimeType: "application/x-yaml", buffer: Buffer.from(yaml) },
  ]);
  await expect(panel.getByText("10 × 5 m · origin -5, -2,5 · dolu %10")).toBeVisible();
  const map = panel.getByTestId("upload-canvas");
  const area = (await map.boundingBox())!;
  await map.click({ position: { x: area.width / 2, y: area.height / 2 } });
  await expect(panel.getByRole("img", { name: "Yüklenen harita; 1 işaret" })).toBeVisible();
  await expect(panel.getByTestId("map-yaml")).toContainText("resolution: 0.25");
  await expect(panel.getByTestId("map-yaml")).toContainText("# markers: charging 1, parking 0, transfer 0");
  await page.screenshot({ path: `${shots}/setup-map-upload.png` });
  await panel.getByLabel("Harita dosyaları").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(panel.getByRole("alert")).toHaveText("Desteklenmeyen dosya: notes.txt");

  // Drafts survive a tab switch but not a reload, and nothing is ever sent.
  await page.getByRole("tablist", { name: "Panel sekmeleri" }).getByRole("tab", { name: "Sistem" }).click();
  await page.getByRole("tablist", { name: "Panel sekmeleri" }).getByRole("tab", { name: "Kurulum" }).click();
  await expect(panel.getByRole("region", { name: "Taslak robotlar" }).getByRole("listitem")).toHaveCount(1);
  await page.reload();
  await page.getByRole("tablist", { name: "Panel sekmeleri" }).getByRole("tab", { name: "Kurulum" }).click();
  await expect(panel.getByRole("region", { name: "Taslak robotlar" }).getByRole("listitem")).toHaveCount(0);
  expect(writes).toEqual([]);
});
