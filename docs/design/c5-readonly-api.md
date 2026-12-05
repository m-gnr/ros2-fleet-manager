# C5 / Aşama 1 — REST ve WebSocket sözleşmesi

## Salt okunur kaynaklar

| Uç | İçerik |
|---|---|
| `GET /api/health` | Web sürecinin oturum kimliği ve snapshot kaynağı için `LIVE` veya `UNAVAILABLE`. |
| `GET /api/fleet` | Robotlar, görevler, istasyonlar, görev sayıları ve harita çerçevesi. WebSocket ile aynı şema. |
| `GET /api/robots` | Robot telemetrisi ve Fleet Manager taşıma sahipliği. |
| `GET /api/robots/{robot_id}` | Seçili robot veya 404. |
| `GET /api/tasks` | Aktif atamalar, kuyruk, preemption bekleyen görevler ve terminal kayıtlar. |
| `GET /api/stations` | İstasyon tipi, config pozu, rezervasyon, iki sahiplik alanı ve doğrulanmış şarj. |
| `GET /api/tasks/{task_id}/trace` | 3 Aralık 2026: bitmiş (`COMPLETED`, `FAILED`, `CANCELED`) görevin son denemesinde robotun izlediği yol; `points` `[x, y, yüklü]` (map, m), `distance_m`, `truncated`. Yalnız görev girişi soketi açıkken kayıtlıdır; FM owner döngüsünden soketle okunur. Açık veya bilinmeyen görev 404, geçersiz kimlik 422, soket yoksa 503. |
| `WS /ws/fleet` | Sunucudan istemciye tam snapshot. |
| `GET /api/ros` | 3 Aralık 2026, ROS sekmesi: FM çalışma zamanındaki salt okunur gözlemin durumu (ortak `/clock` yayıncıları, robot başına yaşam döngüsü, action sunucuları ve aktif hedefler, topic yayıncı sayısı/Hz, TF zinciri). Yalnız API `--ros-socket` ile başlatıldığında kayıtlıdır; soket yoksa veya yanıt yoksa 503. Ayrıntı: [ROS sekmesi](c5-3d-operations.md#ros-sekmesi--tasarım-3-aralık-2026). |
| `WS /ws/ros/echo?topic=…` | 3 Aralık 2026: config'den üretilen listedeki tek topic'in kısaltılmış mesajları, en çok 2/sn. Filo WebSocket'inden ayrıdır; 512 KiB ve 2,2 sn kurallarını etkilemez. Liste dışı topic, yanlış Origin veya üçüncü bağlantı 1008; FM soketi kapanırsa 1013; 2 dk keepalive gelmezse 4000. |

Sağlık ucu web süreci çalışıyorsa 200 döner. Veri uçları kullanılabilir snapshot yoksa 503 döner. Yanıtlar `Cache-Control: no-store` taşır. Görev listesi toplam sayıları ve en fazla 100 satırı taşır. Aktif ve kuyruktaki kayıtlar terminal kayıtlardan önce gelir. UI gösterilen ve toplam satır sayısını ayırır. Terminal durum görev alanından gelir. Güncelleme/terminal zamanı, ilerleme yüzdesi ve ETA için ürün alanı bulunmuyor.

## Zaman, sıra ve tazelik

- `schema_version=1`. `backend_session_id` her FastAPI başlatmada, `source_session_id` her yayıncı başlatmada değişir.
- `sequence` yayıncı oturumu içinde artar. Her mesaj tek başına uygulanabilen tam görüntüdür. İstemci sıra boşluklarına izin verir ve eski sıraları yok sayar. Aynı oturumda ilk mesaj daha önce görüntülenmiş sırayı teyit edebilir. Oturum değişimi bağlantı ortasında görülürse yeniden eşitlenir. Yeni bağlantının ilk geçerli tam görüntüsü yeni oturumu kurar.
- `generated_at_utc` yayıncıdaki UTC duvar saati. Robot `*_sim_ns` alanları ROS simülasyon saatindeki nanosaniyeyi ondalık dizge olarak verir. `status_age_sec` backend monotonik alım saatinden türetilen geçen süredir. `created_at_source_seconds` görev kaynağının sağladığı ham saniyedir. Kaynak sözleşmesi saat türü taşımadığından takvim saatine dönüştürülmez. Görev kaydındaki `created_sim_ns`, `first_assigned_sim_ns`, `assigned_sim_ns`, `started_sim_ns` ve `finished_sim_ns` (3 Aralık 2026) Fleet Manager'ın bağlı `/clock` saatinden alınır ve yine ondalık dizgedir; saat bağlı değilse veya sıfırlandıysa `null` gelir. `start_*`/`end_*` enerji (Wh) ve SoC (%) alanları FM'in atamada ve terminal sonuçta gördüğü Battery Simulator ölçümüdür; ölçüm yoksa `null`dır. `preemption_count` tamamlanan güvenli kesme sayısıdır. `planned_distance_m` ve `planned_transport_wh` son atamadaki Nav2 alım + taşıma mesafesi ve bunun tüketim katsayısıyla çarpımıdır (şarja dönüş, güvenlik payı ve bekleme tüketimi hariç; kalibrasyonsuz). `failure_reason` FAILED sonuçta Executor'ın bildirdiği en fazla 500 karakterlik metindir. Bu alanlar yalnız gösterim içindir; atama, kesme ve enerji kurallarını etkilemez. Ayrıntı: [Görevler sekmesi](c5-3d-operations.md#üst-çubuk-sekmeleri-ve-görevler-sekmesi--3-aralık-2026).
- Robot telemetrisi ve poz için `LIVE`, `STALE`, `NO_DATA`, `BLOCKED`, `UNAVAILABLE` veri güvenilirliği durumlarıdır. `BLOCKED` kaynak oturumu kilididir. Ürün `ERROR` ve rezervasyon `BLOCKED` durumları ayrı alanlardadır.
- Robotun isteğe bağlı `cargo_phase` alanı, canlı Executor `RobotStatus.current_phase` örneğinden gelir. Örnek FM'in etkin taşıma görevi ve atama epoch'u ile eşleştiğinde `MOVING_TO_PICKUP`, `LOADING`, `MOVING_TO_DROPOFF` veya `UNLOADING` yayınlanır. Boşaltma sonundaki yüksüz durum ile başarılı görev sonucu farklı snapshot'larda gelirse geçişte `UNLOADED` yayınlanır. Bu gösterim koliyi teslim noktasında tutar. Yük bilgisi `loaded` alanından okunur.
- Geçersiz batarya SoC ve Wh alanları `null`. Son ölçüm damgası mevcutsa korunabilir. Geçersiz pozda son doğrulanmış poz ve ölçüm damgası saklanır. Kaynağı değişen ya da blokeli robotun pozundan güncel hareket çıkarılmaz.
- Şarj alanı `CHARGING`, `NOT_CHARGING`, `UNAVAILABLE` değerlerini taşır. Şarj dışı istasyonlar `NOT_APPLICABLE` döner. Rezervasyonun `FREE` olması bir görsel konum çıkarımı değildir.
- Tarayıcı taşıma durumları `CONNECTING`, `CONNECTED`, `RECONNECTING`, `DISCONNECTED`. Başarılı WebSocket el sıkışmasından sonra ilk geçerli görüntü geldiğinde bağlantı `CONNECTED` olur. 2,2 sn yeni geçerli görüntü alınmazsa bağlantı yeniden kurulur. Tekrar deneme aralığı 0,4–4 sn.

## Ağ ve kaynak sınırları

API süreci varsayılan olarak `127.0.0.1` dinler. Kabul Compose'u konteyner içi bind'i açıkça seçer ve host portunu yalnız loopback'e yayımlar. Vite da loopback dinler ve tarayıcıyla aynı origin üzerinden API/WS proxy sağlar. Host kontrolü `127.0.0.1` ve `localhost` kabul eder. WebSocket Origin ve CORS, tanımlanan tam loopback origin ile sınırlıdır. Bu kimlik doğrulamasız yerel çalışma düzenidir.

Yayıncı saniyede en çok dört örnek alır. İç dosya 512 KiB ile sınırlıdır. Okuyucu 1,5 sn'den eski görüntüyü düşürür ve eski sıra ya da zaman damgasını yeniden kabul etmez. Sunucu istemci başına bir gönderim ve bir alım bekletir. Sıra yığmak yerine en yeni görüntüyü alır. Gönderim ve kapanış zaman aşımı 1 sn. WebSocket bağlantı sınırı 16, gelen mesaj sınırı 1 KiB ve giriş kuyruğu 1. İstemciden veri mesajı alınırsa bağlantı 1008 ile kapanır. Snapshot kaynağı eskirse veya değişirse kapanış kodu 1013 kullanılır.

## Simülasyon robot hızı

`fleet.warehouse_robot` tanımlı demo profili ve yerel görev soketiyle açılan panel, Robotlar → robot ayrıntısında **Sürüş hız sınırı** ayarını sunar. `GET /api/robots/{robot_id}/speed`, hız sınırını Nav2 parametre servisinden okur. Yanıt `robot_id`, `source_session_id`, `speed_m_s`, `min_speed_m_s` ve `max_speed_m_s` alanlarını taşır. Bu bir hız sınırıdır. Anlık odometri hızı ayrıca ölçülür.

`POST /api/robots/{robot_id}/speed` için JSON gövdesi `source_session_id` ve `speed_m_s` alanlarını içerir. Tanımlı loopback Origin ve canlı robot telemetrisi gerekir. Yerel çalışma süreci, yalnız ilgili robotun `FollowPath.max_vel_x` ve `FollowPath.max_speed_xy` değerlerini atomik olarak ayarlar ve sonucu tekrar okur. Humble DWB'nin hız karesi önbelleğini yenilemek için mevcut `FollowPath.min_speed_theta` değeri istekte tekrar iletilir. Başarılı değişiklik mevcut Nav2 sürecinde geçerlidir. Süreç yeniden başlatılınca profildeki başlangıç değeri yüklenir. Hız sınırı değişikliği görev sahipliğine veya gaz komutu topic'ine yazmaz. Geçersiz sınır 422, oturum çakışması veya ret 409, doğrulanamayan Nav2 yanıtı 503 döner. Canlı doğrulama **henüz yapılmadı**. [Nav2 Humble DWB kaynak kodu](https://github.com/ros-navigation/navigation2/blob/humble/nav2_dwb_controller/dwb_plugins/src/kinematic_parameters.cpp)
