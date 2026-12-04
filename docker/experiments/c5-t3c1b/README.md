# C5-T3C-1B — Deneysel sağlık veto'su

**Varsayılan kapalı, yalnız sıfır-komut.** Bağımsız canlı kabulün güncel sonucu
[son iki engelin kaydında](../../../docs/archive/validation/c5/c5-t3c1b-last-two-2026-11-25.md) tutulur.
Ürün launcher'ı bu dizini veya yeni `SplitHealthProbe` adaptörünü yüklemez.
[Doğrulama ve açık engeller](../../../docs/archive/validation/c5/c5-t3c1b-health-veto-2026-11-24.md).

`CMakeLists.txt`, 1A'nın aynı native işçi, tek DiffDrive joint yazıcısı,
Physics gözlemcisi ve recorder hedeflerini `C5_SPLIT_HEALTH_VETO` ile derler.
`Health.hh` yalnız tanısal HMAC/readback ve veto alıcısıdır; permit servisi,
hareket komutu veya ikinci joint yazıcısı değildir.

`world.py` mevcut 1A/T3B supervision ve odometry/TF fault kanallarını kullanır.
Bu izole fixture'da local costmap değerlendirmesi mevcut sağlık timer
periyodundadır; ürün config'i değiştirilmez. `live.py` görev öncesinde gerçek
AMCL servisine Nav2'nin başlangıç kovaryans öncülünü verir; çıktı gerçek
LiDAR/AMCL'den gelir. Öncül, ölçülmüş lokalizasyon hatası üst sınırı değildir.
Nomotion RPC gerçek AMCL ölçüm üretimini talep eder; pose/TF/odometri veya
ObservationHealth taklidi yayınlanmaz. İmzası bozulmuş/yanlış bağlamlı sağlık
paketleri yalnız açık negatif fixture olarak üretilir.

Güncel kaynak kontrolü, kullanılan overlay/native binary ve yeni DB/session
ile izole çağrı için [çalıştırılmış komut eki](../../../docs/archive/validation/c5/c5-t3c1b-health-veto-commands-2026-11-24.md)
izlenir. `audit.py` gerçek COMMIT/Outbox/ACK, imzalı sağlık/readback, alınan IPC,
fizik öncesi sıfır seçimi ve ayrı fizik sonrası gözlemi karşılaştırır.
Offline denetim HMAC'i tekrar doğruladığını veya fiziksel APPLIED/stop
kanıtladığını iddia etmez. Eksik/başarısız koşu tam kabul üretmez.

Son tanısal kayıtlar gerçek callback/evaluation sürelerini, writer-issued ticket
zamanını, worker doğrulama/IPC zamanlarını ve ayrı REPLAY denetim bitlerini
tutar. Eski başlangıç NO_COMMAND yanıtı daha yeni isteği iptal etmez; eski
ACTIVE yanıtı kalıcı olarak reddedilir. Kaynak ölçüm bütçeleri değişmez.
Pahalı library mapping incelemesi görev/permit oluşmadan önce yapılır.

Nonzero, rearm, rollover, hold/resume ve fiziksel release yoktur.
`StopEnvelope` **UNBOUNDED**, ROS mesaj yayıncısının kimliği **UNKNOWN** kalır.
Gazebo Physics veya son yazıcı arızasında bağımsız donanım freni yoktur.
