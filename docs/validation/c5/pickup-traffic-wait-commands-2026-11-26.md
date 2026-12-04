# C5 — Yüksüz alım trafik tanısı komutları

Komutlar depo kökünden çalıştırıldı. Başlatıcı `config/fleet.warehouse-30x18.yaml` profilini, üç robotu, mevcut PeerRobotLayer’ı ve Chrome panelini kullandı.

```sh
./scripts/start_demo.sh
```

İkinci terminalde `SESSION` başlatıcının bildirdiği oturum adıdır. Tanı ayrı bir süreçtir ve `/evidence` oturuma ait host dizinine bağlıdır.

```sh
docker exec "$SESSION" bash -ec '
  source /opt/ros/humble/setup.bash
  source /c5-cache/install/local_setup.bash
  export PYTHONPATH=/workspace:/workspace/backend:/workspace/fleet-visualizer/bridge:${PYTHONPATH:-}
  exec python3 docker/simulation-warehouse-grid/peer_awareness_probe.py \
    config/fleet.warehouse-30x18.yaml /evidence/live/peer-probe-pickup-traffic.jsonl \
    --duration 900 --pickup-traffic
'
```

## Ham kanıt

| Kayıt | Yol |
|---|---|
| Beta–Gamma referansı | `/tmp/c5-demo-20261125T223923Z-00a4cb842196/live/ros.jsonl`, `simulation.log` ve `fleet.sqlite3` |
| Soğuk başlangıç GUI gönderimleri ve görev sonuçları | `/tmp/c5-demo-20261125T230139Z-c86e1df262ce/pickup-traffic-gui.jsonl` ve `pickup-traffic-tasks.png` |
| Soğuk başlangıç ROS ve denetleyici/peer kanıtı | `/tmp/c5-demo-20261125T230139Z-c86e1df262ce/live/ros.jsonl` ve `live/pickup-traffic.jsonl` |
| Soğuk başlangıç karşılaşma ölçümleri | `/tmp/c5-demo-20261125T230139Z-c86e1df262ce/pickup-traffic-window.json` |
| Soğuk başlangıç rota/peer geometrisi | `/tmp/c5-demo-20261125T230139Z-c86e1df262ce/pickup-traffic-route-replay.json` |
| Hazırlık tekrarı ve Executor UUID eşlemesi | `/tmp/c5-demo-20261125T230938Z-84cde9e8df00/live/peer-probe-pickup-traffic.jsonl`, `executor_robot_*.log`, `ros.jsonl` ve oturum kökündeki `pickup-traffic-gui.jsonl` |

İki oturumun başlatıcısına `SIGINT` gönderildi. İki `live/shutdown.json` kaydında da 11 süreç `0` koduyla çıktı.

## Regresyon

```sh
PYTHONPATH="$PWD:$PWD/backend:$PWD/ros2_ws/src/fleet_robot_executor:$PWD/ros2_ws/src/fleet_battery_simulator" \
  python3 -m pytest -q tests/test_peer_awareness_config.py tests/test_executor_safety.py \
    tests/test_executor_state_machine.py tests/test_traffic_child_binding.py tests/test_traffic_core.py
python3 -m py_compile docker/simulation-warehouse-grid/peer_awareness_probe.py \
  ros2_ws/src/fleet_robot_executor/fleet_robot_executor/node.py
git diff --check
```

Host seçkisi 76 geçti, atlama yok. Derleme ve diff denetimi geçti.

Humble seçkisi normal demo image’ıyla, `--network none`, ayrı domain 173, CycloneDDS ve demo overlay’i salt okunur bağlı olarak çalıştırıldı. `PYTEST_DISABLE_PLUGIN_AUTOLOAD=1` ve `PYTHONPATH` içinde `/workspace`, `/workspace/backend` ve `/workspace/ros2_ws/src/fleet_robot_executor` kullanıldı. `python3 -m pytest -q -p no:cacheprovider tests/test_executor_ros2_node.py tests/test_executor_lifecycle_integration.py tests/test_executor_safety_ros2.py` sonucu 20 geçti, atlama yok. Belirsiz görevleri sonlandıran testlerin ActionServer kapanış uyarıları logda duruyor. Log `/tmp/c5-pickup-traffic-ros-tests-20261126.log`.
