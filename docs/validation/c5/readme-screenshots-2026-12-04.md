# C5 — README ekran görüntüsü koşusu

4 Aralık 2026 · Dal `codex/c5-robot-route-colors`, taban `1883603`. Amaç, iki dilli README için canlı demodan ekran görüntüsü almaktı. Kod, config veya Compose değişmedi. Bu kayıt yeni bir kabul ölçütü değildir.

## Ortam ve komutlar

- Başlatma: depo kökünde `./scripts/start_demo.sh`. Oturum `c5-demo-20261204T074903Z-b20cec8510e9`, `ROS_DOMAIN_ID=232`, profil `config/fleet.warehouse-30x18.yaml`. Başlatıcı `READY — 3 robot, AMCL/Nav2/TF, API/WebSocket ve Vite hazır` yazdı.
- Görevler, panelin kullandığı `POST /api/tasks` ucuyla gönderildi: aynı origin, JSON, güncel `source_session_id` ve `profile_digest`.
  - 1. tur: `pick_A1 → delivery-01` HIGH, `pick_D2 → shipping_2` MEDIUM, `pick_E1 → packing_1` LOW, `pick_B2 → shipping_3` LOW.
  - 2. tur: `pick_E1 → packing_2` LOW, `pick_D1 → packing_1` LOW, `inbound_1 → pick_C1` LOW, `pick_B1 → quality_1` HIGH.
  - `pick_C1 → inbound_1` isteği 422 `Invalid task endpoints, roles or request` aldı; `inbound_1` alım rolündedir. Görev oluşmadı. Aynı nokta çifti ters yönde gönderildi.
- Ekran görüntüleri: `frontend/node_modules` içindeki Playwright, yerel Chrome kanalı, headless, `--use-angle=swiftshader --enable-unsafe-swiftshader`, 1600 × 900. Dil ve sahne ayarları `fleet-c5-settings` anahtarıyla verildi. Sağ panel görüntüleri `sips` ile kırpıldı. Çıktılar [assets/screenshots](../../../assets/screenshots/) altındadır.

## Sonuç

| Ölçüt | Sonuç |
|---|---|
| Görevler | 8/8 `COMPLETED` (`GET /api/tasks`), `preemption_count` hepsinde 0. 2. turdaki HIGH görev boştaki Gamma'ya atandı; preemption oluşmadı ve bu koşu preemption kanıtı değildir. |
| Robotlar | Son okumada Alpha ve Gamma `IDLE`, Beta `RETURNING_TO_PARK`; SoC yaklaşık %76–80. |
| Örnek görev ayrıntısı | Gamma `pick_A1 → delivery-01`: 3 dk 19 sn yürütme, 9,3 Wh (SoC %100 → %91), kalibrasyonsuz tahmin 9,4 Wh, planlanan 46,8 m / izlenen 46 m. |
| Panel | WebGL sahnesi headless Chrome'da çizildi; `3/3 TF LIVE`, robot rotaları ve costmap katmanı görüldü. |

## Gözlemler ve sınırlar

- Sayfa açıldıktan sonraki ilk saniyelerde ve kırpılan bazı karelerde `Stale data` veya `WAITING FOR TF` göründü. Sistem sekmesinin bir karesinde robot durum yaşı 4,2–4,3 sn, gerçek zaman oranı 0,71–0,95× idi. Yazılım WebGL render'ı aynı makinede CPU yükü oluşturur; bu kayıt nedeni ayrıştırmadı. README'de mümkün olduğunca 14 sn ısınmadan sonra çekilmiş `LIVE` kareler kullanıldı.
- Kurulum, Ayarlar ve ROS sekmeleri yalnız görüntülendi; işlevleri bu koşuda sınanmadı.
- Gazebo teması veya fiziksel güvenlik bu koşuda ölçülmedi.

## Host test seçkisi

README komutları `.venv` içinde çalıştırıldı (pytest ve `requirements-c1.txt` / `requirements-c5-test.txt` aynı ortama kuruldu):

```text
python -m fleet_config config/fleet.yaml                    → VALID: 2 robots
python -m fleet_config config/fleet.warehouse-30x18.yaml    → VALID: 3 robots
python -m pytest -q -rs tests/ ros2_ws/src/fleet_robot_executor/test
  → 2 failed, 793 passed, 34 skipped
```

Başarısız iki test README değişikliğinden bağımsızdır ve bu kayıtta düzeltilmedi:

- `tests/test_b6b4_topology.py::test_default_sources_unchanged`: `docker/simulation-warehouse-grid/serve.py` SHA-256 parmak izi kayıtlı değerle eşleşmiyor.
- `tests/test_warehouse_operations.py::test_distributed_profile_clearance_capacity_and_old_profiles`: üretilen dünyada beklenen 5 yerine 9 `sensor` öğesi var.

Atlanan 34 test ROS 2 Humble/rclpy gerektirir; atlama başarı sayılmaz.
