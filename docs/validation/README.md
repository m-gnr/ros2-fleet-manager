# Doğrulama kayıtları

Bu dizin projenin güncel ve nihai doğrulama kayıtlarını tutar. Daha eski aşama raporları, komut ekleri ve ham kanıt klasörleri (C1–C3, DDS, simülasyon A–B3, C4.1–C4.4, C5 ara aşamaları, Visualize V1–V6 ve deneysel trafik T/B serileri) [arşivde](../archive/validation/README.md) değiştirilmeden korunur. Arşivdeki sonuçlar tarihseldir; bu düzenlemede yeniden çalıştırılmadı.

Kod blokları geçmişte çalıştırılan komutları ve alınan çıktıları aynen korur. Eski Compose yolları için [güncel yol kılavuzunu](../../docker/compose/README.md) kullanın.

## Canlı demo ve panel

| Kayıt | Kapsam ve sonuç |
|---|---|
| [README ekran görüntüsü koşusu](c5/readme-screenshots-2026-12-04.md) | Canlı üç robot demosu, 8/8 görev `COMPLETED`; host seçkisinde 2 önceden var olan test başarısız. |
| [Üç robot demo başlatıcısı](c5/start-demo-launcher-2026-11-17.md) · [V1.1 telemetri ve kapanış](c5/start-demo-launcher-v1-1-2026-11-17.md) | Tek komutla üç robot, `3/3 TF LIVE`, sinyal ve ebeveyn kaybında temiz kapanış. |
| [Başlatıcıda PeerRobotLayer](c5/start-demo-peer-layer-2026-11-25.md) | Varsayılan demoda robot farkındalık katmanı açık. |
| [Robot ve rota renkleri](c5/c5-robot-route-colors-2026-11-25.md) | Robot kimliğine göre renkli robot ve gözlemlenen Nav2 rotası. |
| [Dağıtılmış 30 × 18 m depo](c5/warehouse-30x18-validation-2026-11-11.md) | Demo profilinin ortak raster, yaklaşma noktaları ve katalog görev girişi. |
| [Dinamik batarya kontrolleri](c5/battery-control-validation-2026-11-12.md) | Varsayılan kapalı test aracı; host, ROS servisi ve izole Chrome. |

### Panel sekmeleri (3–4 Aralık 2026)

[Görevler](c5/tasks-tab-2026-12-03.md) · [Robotlar](c5/robots-tab-2026-12-03.md) · [İstasyonlar](c5/stations-tab-2026-12-03.md) · [Sistem](c5/system-tab-2026-12-03.md) · [ROS](c5/ros-tab-2026-12-03.md) · [Ayarlar](c5/settings-tab-2026-12-04.md) · [İngilizce dil desteği](c5/english-language-2026-12-04.md) · [Kurulum](c5/setup-tab-2026-12-04.md) · [Yük durumu ve görev geçmişi](c5/load-and-history-2026-12-05.md). Bunlar fixture tarayıcı testleridir; ROS sekmesi canlı ROS ile, Kurulum ve İngilizce canlı demoda ayrıca denenmedi.

## Navigasyon ve trafik

| Kayıt | Kapsam ve sonuç |
|---|---|
| [Dolu alım ve bırakma noktalarında bekleme](c5/transfer-point-wait-2026-12-05.md) | B2 hata zinciri kullanıcı koşusunda doğrulandı. Bekleme eklentisinin canlı kabulü açık. |
| [Geçici sıkışmada bekleme ve yeniden planlama](c5/traffic-recovery-2026-11-26.md) · [Komutlar](c5/traffic-recovery-commands-2026-11-26.md) | **DOĞRULANDI.** Kontrollü takılmadan sonra bekleme, yeniden plan ve aynı görevin tamamlanması. |
| [253 costmap bandından kontrollü çıkış](c5/followpath-clearance-2026-11-26.md) | Canlı Beta–Gamma karşılaşmasında 0,271 m kaçış, yeniden plan, sıfır temas. |
| [FollowPath kaçışı](c5/followpath-escape-2026-11-26.md) · [Komutlar](c5/followpath-escape-commands-2026-11-26.md) · [Beta–Gamma karşılaşması](c5/followpath-escape-peer-encounter-2026-11-26.md) · [Komutlar](c5/followpath-escape-peer-encounter-commands-2026-11-26.md) | Kaçış eklentisinin geliştirme ve karşılaşma koşuları. |
| [Yüksüz alım trafik tanısı](c5/pickup-traffic-wait-2026-11-26.md) · [Komutlar](c5/pickup-traffic-wait-commands-2026-11-26.md) | Salt okunur tanı; canlı koordineli bekleme kabulü açık. |
| [C5-T3C-2A kontrollü hareket öncesi hazırlık](c5/c5-t3c2a-preparation-2026-11-25.md) · [Komutlar](c5/c5-t3c2a-preparation-commands-2026-11-25.md) | Deneysel trafik serisinin son durumu: hareketli geçiş BLOCKED, StopEnvelope UNBOUNDED, varsayılan kapalı. |

## Batarya, şarj ve uçtan uca kabul

| Kayıt | Kapsam ve sonuç |
|---|---|
| [C4 kabul listesi](c4/c4-acceptance-2026-11-06.md) | C4 kabul ölçütleri ve sınırları. |
| [C4.5 uçtan uca rapor](c4/c4-5-validation-2026-11-06.md) · [Komut eki](c4/c4-5-commands-2026-11-06.md) | Gerçek Wh ile robot ataması, batarya kesintisi, iki robotun şarj devri ve şarj sonrası gerçek HIGH preemption. |

## Depo ve dokümantasyon denetimi

- [26 Ekim 2026 düzenleme ve kod/karar fark incelemesi](organization/organization-validation-2026-10-26.md): hedef ile kodun ayrıldığı yollar; [AGENTS.md](../../AGENTS.md) bu kayda bağlıdır.

## Sınırlar

AMCL kasıtlı ofset testi 1 geçti / 1 kaldıdır ([arşiv](../archive/validation/simulation/amcl/simulation-stage-amcl-test-2026-10-23.md)). İki ve üç robot kanıtı daha büyük ölçeği, dar koridorda deadlock olmamasını veya nihai üç servisli dağıtımı kanıtlamaz. Kısa koşular tepe yük ve ölçek garantisi vermez.
