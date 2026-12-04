# C5 — Geçici sıkışma kurtarması doğrulama komutları

## Depo ve ROS 2 regresyonu

Depo kökünden çalıştırıldı. `SESSION` normal demo başlatıcısının doğrulama oturumu adıdır.

```sh
python3 -m fleet_config config/fleet.warehouse-30x18.yaml
PYTHONPATH="$PWD:$PWD/backend:$PWD/ros2_ws/src/fleet_robot_executor:$PWD/ros2_ws/src/fleet_battery_simulator" \
  python3 -m pytest -q tests/test_config.py tests/test_peer_awareness_config.py \
    tests/test_executor_safety.py tests/test_executor_state_machine.py \
    tests/test_traffic_child_binding.py tests/test_traffic_core.py

RECOVERY_OVERLAY=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/c5-cache"}}{{.Source}}{{end}}{{end}}' "$SESSION")/install
docker run --rm --network none -e ROS_DOMAIN_ID=173 \
  -e RMW_IMPLEMENTATION=rmw_cyclonedds_cpp -e PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 \
  -v "$PWD:/workspace:ro" -v "$RECOVERY_OVERLAY:/overlay:ro" -w /workspace \
  ros2-fleet-c5-validation:humble-fortress bash -ec '
  source /opt/ros/humble/setup.bash
  source /overlay/local_setup.bash
  export PYTHONPATH=/workspace:/workspace/backend:/workspace/ros2_ws/src/fleet_robot_executor:/workspace/ros2_ws/src/fleet_battery_simulator:${PYTHONPATH:-}
  python3 -m pytest -q -p no:cacheprovider tests/test_executor_ros2_node.py \
    tests/test_executor_lifecycle_integration.py tests/test_executor_safety_ros2.py
'
docker exec "$SESSION" bash -ec '
  source /opt/ros/humble/setup.bash
  cmake --build /c5-cache/build/fleet_nav2_escape --target clearance_test
  ctest --test-dir /c5-cache/build/fleet_nav2_escape --output-on-failure
'
git diff --check
```

## Kullanıcı görevinin üç robotla tekrarı

```sh
./scripts/start_demo.sh
```

Kullanıcı oturumu çalışırken ayrı doğrulama oturumu `c5-demo-20261126T105152Z-543e5bcebaf5` başlatıldı. Aşağıdaki komutlar o oturuma ait görev gönderim ve ROS aboneliği betiklerini kullanır.

```sh
docker exec "$SESSION" bash -ec '
  source /opt/ros/humble/setup.bash
  source /c5-cache/install/local_setup.bash
  export PYTHONPATH=/workspace:${PYTHONPATH:-}
  python3 /evidence/observe-recovery.py
'
# Ayrı terminalde, oturum boşken
python3 "/tmp/$SESSION/replay-recovery.py" "/tmp/$SESSION"
```

Salt okunur ROS gözlemcisi `wait`, `follow_path`, `navigate_to_pose` ve `execute_task` durumlarını UUID, kaynak damgası ve simülasyon saati ile `recovery-actions.jsonl` dosyasına yazdı. Python istemcisi `GET /api/task-catalog` üzerinden kaynak oturumunu ve profil özetini alıp `POST /api/tasks` ile üç `MEDIUM pick_C2 → delivery-01` görevi oluşturdu. Gönderimler arasında sırasıyla 2,24 ve 0,76 duvar saati saniyesi bekledi. İlk çalıştırmada yazma isteği HTTP 503 aldı, görev oluşmadı. Tekrar hazır aynı oturumda üç istek HTTP 201 aldı. Geçici HTTP 503 yüzünden kesilen durum sorgusu aynı görev kimlikleriyle sürdürüldü. Gönderimler ve görev geçişleri `traffic-recovery-replay.jsonl` dosyasındadır.

Üç görev tamamlanınca başlatıcıya `Ctrl+C` ile kontrollü kapanış sinyali verildi. 11 süreç sıfır koduyla çıktı. Gazebo temas, ROS sonuç ve süreç kanıtı sırasıyla `live/ros.jsonl`, `live/executor_robot_*.log`, `live/simulation.log` ve `live/shutdown.json` dosyalarındadır.

## Kontrollü geçici ilerleyememe

Bunun için yeni boş demo `c5-demo-20261126T110105Z-816acb7bbbdf` kullanıldı. Önceki `c5-demo-20261126T105808Z-c0ffa091df7f` açılışında TF readiness süresi doldu ve görev aşamasına gelinmedi. Mevcut prob Alpha'nın Nav2 hızını 0,001 m/s ile sınırlar ve denetleyici hatasında sınırı kaldırır.

```sh
API_PORT=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["api_port"])' "/tmp/$SESSION/session.json")
UI_PORT=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["ui_port"])' "/tmp/$SESSION/session.json")
docker exec "$SESSION" bash -ec '
  source /opt/ros/humble/setup.bash
  source /c5-cache/install/local_setup.bash
  export PYTHONPATH=/workspace:/workspace/backend:${PYTHONPATH:-}
  exec python3 docker/simulation-warehouse-grid/followpath_escape_probe.py \
    config/fleet.warehouse-30x18.yaml /evidence/live/wait-replan-probe.jsonl \
    --api-port "$1" --origin "http://127.0.0.1:$2" \
    --robot robot_alpha --pickup pick_C2 --dropoff delivery-01
' recovery-probe "$API_PORT" "$UI_PORT"
```

Prob çıkış kodu 0 verdi. `live/wait-replan-probe.jsonl`, `live/simulation.log`, `live/ros.jsonl` ve `live/executor_robot_alpha.log` aynı yeniden planlama ve gerçek terminal sonucu kaydetti. Güncellenmiş davranışı kullanabilmesi için bu oturum açık bırakıldı.

## Diyagram

`failure-operator-recovery.mmd` mevcut temayla Mermaid CLI 11.12.0 kullanılarak SVG'ye dönüştürüldü. Katalogdaki Mermaid bloğu kaynakla eşleşti ve SVG XML olarak ayrıştırıldı.

```sh
npx --offline --yes --package @mermaid-js/mermaid-cli@11.12.0 mmdc \
  -i docs/diagrams/src/failure-operator-recovery.mmd \
  -o docs/diagrams/svg/failure-operator-recovery.svg \
  -c /tmp/c5-traffic-recovery-mermaid.json -b white
```
