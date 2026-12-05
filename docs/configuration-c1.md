# C1 — Konfigürasyon Altyapısı Belgesi

Bu belge, `config/fleet.yaml` dosyasının şema yapısını, veri tiplerini, fiziksel birimlerini, doğrulama kurallarını ve C1 aşamasında alınan tasarım kararlarını açıklar.

## 1. Amaç ve Kapsam

- **Tek Yapılandırma Kaynağı:** Sistemin tek düzenlenebilir filo tanım kaynağı `config/fleet.yaml` dosyasıdır. Ayrı bir `stations.yaml` veya paralel yapılandırma dosyası kullanılmaz.
- **Config-Driven İlkesi:** Robot sayısı, isimleri, başlangıç pozları, Nav2 adresleri ve istasyon tanımları kod içine gömülmez. Kod değişikliği gerekmeksizin yalnızca YAML dosyası üzerinden 1, 2 veya 3 robot tanımlanabilir.
- **Fail-Fast Doğrulama:** Konfigürasyon, sistem başlatılmadan önce hem JSON Schema (`config/fleet.schema.json`) hem de Pydantic veri sözleşmesi (`fleet_config/models.py`) ile doğrulanır. Hatalı girdilerde sistem açık hata mesajıyla durur; örtük varsayılan değerler üretilmez.

## 2. Yapılandırma Alanları ve Fiziksel Birimler

`config/fleet.yaml` dosyası dört ana bloktan oluşur:

### 2.1 `fleet`
Genel filo ve ortam parametreleri:
- `name` (string): Filo tanıtıcı adı.
- `map_path` (string): Harita YAML dosyasının `fleet.yaml` dizinine göre bağıl yolu (örn. `map/map.yaml`).
- `use_sim_time` (boolean, sabit `true`): Tüm düğümlerin Gazebo `/clock` zamanını kullanmasını zorunlu kılar.
- `nav2_escape_radius_m` (isteğe bağlı, 0,5 m'den büyük ve en çok 1,0 m): C5 depo başlatıcısında Nav2 kaçış adayı aramasının üst yarıçapı. Sekiz yön üst sınırda, üst sınır ile 0,40 m arasındaki orta noktada ve 0,40 m'de denenir. Üretici, yarıçapı robot footprint'i ve costmap çözünürlüğüyle birlikte yerel pencereye sığdırır. Alan boşsa depo profili varsayılan Nav2 ağacını kullanır.
- `battery_models` (sözlük): Robot tiplerine göre batarya parametreleri:
  - `usable_capacity_wh` (float > 0): Kullanılabilir net batarya kapasitesi (**Watt-saat / Wh**).
  - `consumption_wh_per_meter` (float > 0): Hareket tüketim katsayısı $k$ (**Wh/m**).
  - `idle_power_w` (float $\ge$ 0): Bekleme gücü (**Watt / W**).
  - `charge_power_w` (float > 0): İstasyon şarj gücü (**Watt / W**).

> [!NOTE]
> Batarya katsayıları (100 Wh, 0.20 Wh/m, 2 W, 20 W) C1 aşaması için PDF'deki örnek değerlerdir; kalibrasyon C4 aşamasına bırakılmıştır.

### 2.2 `robots`
Filodaki robotların listesi (en az 1 robot):
- `id` (string, regex `^[A-Za-z_][A-Za-z0-9_]*$`): Benzersiz robot tanıtıcısı (örn. `robot_1`).
- `name` (string): Robot adı.
- `namespace` (string, ROS 2 namespace formatında, örn. `/robot_1`): Robotun düğüm ve topic isim alanı.
- `initial_pose`:
  - `x` (float): Harita koordinat sisteminde X konumu (**metre**).
  - `y` (float): Harita koordinat sisteminde Y konumu (**metre**).
  - `yaw` (float): Harita koordinat sisteminde yönelim açısı (**radyan**).
- `battery_model` (string): `fleet.battery_models` altında tanımlı bir batarya modeline referans.
- `nav2_action_name` (string): Robotun Nav2 NavigateToPose action adresi (örn. `/robot_1/navigate_to_pose`). Robotun kendi namespace'i altında bulunmalıdır.
- `nav2_params_path` (string): Nav2 parametre şablonunun bağıl yolu (örn. `simulation-b3-params.template.yaml`).

### 2.3 `stations`
Fiziksel tesis kaynakları:
- `charging_stations` (liste, en az 1 istasyon):
  - `id` (string): Benzersiz istasyon tanıtıcısı.
  - `pose` (`x`, `y`, `yaw`): İstasyon koordinatları (m, radyan).
  - `tolerance_radius` (float > 0): Şarj temas alanı yarıçapı (**metre**).
- `parking_stations` (liste): Bekleme ve park noktaları.
- `safe_waiting_areas` (liste): Güvenli bekleme alanları.

Tüm istasyonlar ve park alanları arasında `id` ve `(x, y)` fiziksel konum çakışması engellenir.

### 2.4 `policies`
Görev yönetimi ve operasyon politikaları:
- `assignment` (sabit `"priority_fifo_nearest_eligible"`): Öncelik ve FIFO tabanlı en yakın uygun robot ataması.
- `preemption_priority` (sabit `"HIGH"`): Yalnızca HIGH görevler güvenli kesme yapabilir.
- `max_preemptions` (sabit `2`): Bir görevin en fazla kesilme sayısı ($N=2$ koruması).
- `extra_swap_enabled` (sabit `false`): İki robotlu takas MVP'de kapalıdır.
- `automatic_retry` (sabit `false`): Nav2 hatalarında otomatik yeniden deneme yapılmaz.
- `automatic_reassignment` (sabit `false`): Hatalı görev başka robota otomatik yeniden atanmaz.
- `charge_target_soc_percent` (sabit `80`): Normal şarj hedef eşiği (**%**).
- `charge_queue` (sabit `"lowest_soc_fifo"`): Düşük SoC öncelikli, eşitlikte FIFO şarj kuyruğu.
- `emergency_soc_percent` (float, %): Kritik acil rezerv eşiği (örn. `8.0`).
- `low_soc_percent` (float, %): Şarj kuyruğuna yönlendirme eşiği (örn. `25.0`). Eşik kuralı: `emergency_soc_percent < low_soc_percent < charge_target_soc_percent`.
- `safety_margin_wh` (float $\ge$ 0): Enerji hesaplama güvenlik payı (**Wh**, örn. `10.0`).

Fleet Manager başlarken builder, zorunlu `emergency_soc_percent` ve `safety_margin_wh` alanlarını C1 doğrulayıcısından alıp Scheduler'a aktarır. Scheduler normal atamada, preemption aday seçiminde ve terminal sonuç ya da canlı rota sonrası yeniden zamanlamada aynı değerleri kullanır. Geçersiz dosya veya eksik doğrulayıcı bağımlılığı başlangıç hatası üretir. Doğrudan domain nesnesi oluşturan çağrılar temsili varsayılanları kullanabilir.

Scheduler son kabul edilen `RobotStatus` SoC'sini, robotun kendi batarya kapasitesini ve Wh/m katsayısını kullanır. Nav2'nin pickup, taşıma ve şarja kaçış mesafelerine ait enerjiye güvenlik marjı bir kez eklenir. Rezerv, kalan enerjiden düşülür.

C4.1 Battery Simulator mevcut modeli doğrudan yükler. Senaryo başlangıcındaki enerji `usable_capacity_wh` değeridir. Bu aşama için YAML şeması değişmedi. Tüketim hesabı ve ROS yayını [C4.1 raporunda](archive/validation/c4/c4-1-validation-2026-11-06.md) açıklanır.

C4.4 mevcut `charge_power_w`, `tolerance_radius`, düşük SoC ve %80 hedef alanlarını kullanır. Şarj girişi yalnız fiziksel temas ve kaynak sahipliği doğrulandığında simülasyon süresinden hesaplanır. [C4.4 fiziksel şarj sözleşmesi](archive/validation/c4/c4-4-validation-2026-11-06.md)

## 3. Doğrulama Seviyeleri ve Kuralları

1. **Sentaks ve Biçim Doğrulaması:** YAML ayrıştırmasında anahtar tekrarları (`duplicate keys`) ve string dışı anahtarlar engellenir.
2. **Şema Doğrulaması (`fleet.schema.json`):** Draft 2020-12 uyumlu JSON Schema ile tipler, aralıklar, regex desenleri ve zorunlu alanlar denetlenir. Şemada örtük varsayılanlar (`default`) bulunmaz; tüm operasyonel parametreler açıkça tanımlanmalıdır.
3. **Pydantic Semantik Doğrulaması (`fleet_config/models.py`):**
   - Robot ID, isim, namespace, action ve başlangıç pozlarının benzersizliği.
   - İsim alanlarının iç içe geçmemesi (nested namespace collision koruması).
   - Robot batarya modelinin `fleet.battery_models` içinde varlığı.
   - Güvenlik marjının ($E_{margin}$) kullanılabilir net enerjiyi tüketmemesi ($E_{margin} < C_{usable} \cdot (1 - SoC_{emergency}/100)$).
   - İstasyon kaynak ID ve fiziksel koordinat çakışmalarının önlenmesi.
4. **Dosya ve Varlık Referansı Doğrulaması (`fleet_config/loader.py`):**
   - `map_path` dosyasının mevcudiyeti ve harita YAML içindeki `image` dosyasının (`map.pgm`) fiziksel varlığı.
   - Robot `nav2_params_path` şablonunun mevcudiyeti, yer tutucu sentaksı ve `use_sim_time: true` parametre bloğunun varlığı.

## 4. Açık Mimari Kararlar ve Notlar

> [!NOTE]
> **İstasyon Yapılandırma Yerleşimi:** Nihai Mimari PDF'nin Bölüm 3 tablosunda istasyonlar için `fleet.stations` ifadesi geçerken, Bölüm 10 örnek YAML'ında `stations` kök düzeyde gösterilmektedir. C1 uygulamasında modülerliği ve okunabilirliği korumak adına Bölüm 10'daki kök düzey `stations` yapısı uygulanmıştır. İlerleyen aşamalarda değişiklik talep edilirse şema ve Pydantic modeli bu karara göre güncellenecektir.

## İsteğe bağlı depo yerleşim profili

[Filo yerleşim örneği](../config/fleet.warehouse-grid.yaml), `warehouse` bloğunu şarj ve park kaynaklarıyla aynı YAML dosyasına koyar. Geometri koordinatları `map` çerçevesinde metre, poz açıları radyandır. `grid_m` dikdörtgen kenarları, kapı boşluğu ve transfer merkezleri için hizalamayı tanımlar. `bounds` çevrenin dört kenarını, `door` kenar üzerindeki tek açıklığı tanımlar. `racks`, `aisles`, `zones` ve `transfer_points` raf ayak izlerini, açık koridorları, operasyon ceplerini ve görev uçlarını belirtir.

Şarj ve park merkezleri ile yaklaşma yönü, aynı profilin kök `stations` pozlarından gelir. `warehouse.transfer_points` yer işareti ve görev ucu kataloğudur. Etkin görev kendi snapshot pozunu taşır. `--fleet` ile bu profil açıldığında salt okunur `GET /api/warehouse-layout`, çalışan kaynak snapshot’ı profille eşleştiği sürece geometriyi sunar. İstasyon düzenlemesi için ilgili profili yeniden yükleyen kontrollü süreç başlangıcı gerekir. 20 × 12 m profili `width` ve `depth` ile açılır. W/E/S/N değerleri merkezden türeyen sınırları, bunlara eklenen sayılar metre cinsinden ofsetleri gösterir. Örneğin `E-4.75` doğu kenarından 4,75 m içeridir. Sayısal koordinatlar merkez çerçevesinde kalır. Rafların ölçüsü korunur. Geçitleri kapatan veya ızgara hizasını bozan ölçüler doğrulamada reddedilir.

`fleet.map_path: warehouse:generated` kullanan profil için `scripts/generate_warehouse_grid.py` aynı çözülmüş veriden SDF, PGM, harita YAML’i ve iki Nav2 parametre dosyası üretir. Nav2 harita sunucusu ve yerel/küresel costmap statik katmanları üretilen haritayı kullanır. Tarayıcı da API’nin aynı çözülmüş duvar ve raf ayak izlerini kullanır. [Üretim ve canlı doğrulama](archive/validation/c5/warehouse-grid-20x12-validation-2026-11-08.md)

Bölgeye eklenen isteğe bağlı `callout` noktası map çerçevesinde etiketin tercih edilen yeridir. Nokta ızgarada, tüm bölge ve raf ayak izlerinin dışında olmalıdır. Şarj yaklaşma uzunluğu fiziksel pedin ön yüzünden ölçülür. [Açıklık denetimi](archive/validation/c5/warehouse-grid-clearance-2026-11-08.md)

## Dağıtılmış operasyon profili

[30 × 18 m profili](../config/fleet.warehouse-30x18.yaml) aynı sözleşmenin yeni bir örneğidir. 20 × 12 m ve 12 × 8 m dosyaları ayrı profil olarak korunur. `width` ve `depth` çevre boyutlarını bir kez tanımlar. `grid_m` değişmemiştir.

30 × 18 m demo profilindeki `fleet.warehouse_robot`, üç robotun Gazebo şasi ölçeğini ve Nav2 hız sınırlarını belirler. `chassis_scale: 1.50`, mevcut şasi görselini ve çarpışma kutusunu üç eksende %50 büyütür. Son ölçüler 0,75 × 0,45 × 0,15 m'dir. Şasi ataleti ölçeğin karesiyle çarpılır. Yan sensörlerin yatay konumları aynı oranda ölçeklenir. Panel, aynı katsayıyı mevcut Burger modeline uygular ve yükü Executor telemetrisine göre gösterir.

`footprint_radius_m` metre cinsinden yerel ve küresel costmap yarıçapıdır. Aynı değer peer robot katmanına ve kaçış hesabına aktarılır. Statik yaklaşma doğrulaması bu değerle `warehouse.approach_clearance_m` değerinin büyüğünü kullanır. `min_speed_m_s`, `default_speed_m_s` ve `max_speed_m_s` doğrusal sürüş sınırlarıdır. Demo Nav2 başlarken 0,30 m/s kullanır. Operatör 0,15–0,50 m/s arasında robot başına sınır seçebilir. Velocity smoother üst sınırı profildeki maksimumdur. Bu ayarlar için canlı Gazebo/Nav2 doğrulaması **henüz yapılmadı**. [API sözleşmesi](design/c5-readonly-api.md#simülasyon-robot-hızı)

| Alan | Birim / anlam | Doğrulama |
|---|---|---|
| `aisles[].role` | `main`, `cross`, `access` | Ana koridor en az 1,75 m, enine geçit en az 1,50 m |
| `transfer_points[].pose` | m ve rad, `map` çerçevesinde robot yaklaşma merkezi | Kendi bölgesinde, ızgarada ve serbest alanda |
| `zone_id` | Bölge kimliği | Noktanın alım/teslim türüne uygun bölge |
| `rack_id` | Hizmet verilen raf bloğu | Var olan rafı gösterir, yaklaşma yönü en yakın raf yüzüne bakar |
| `roles` | İzinli `pickup` / `dropoff` işlemleri | Boş ve yinelenen rol reddedilir. Raf noktası her iki işlemde kullanılabilir |
| `label` | Operatöre gösterilen kısa yer adı: harf + sayı (`A1`, `S2`, `K1`). Ad rolü değil yeri anlatır; rol `roles` alanından gelir. `id` görev API anahtarı olarak kalır | İsteğe bağlı. `^[A-Z]{1,2}[0-9]{1,2}$` dışı ve yinelenen etiket reddedilir. 30 × 18 m profilinde raflar `A1`–`E2`, mal kabul `M1`–`M2`, paketleme `P1`–`P2`, sevkiyat `S1`–`S3`, kalite `K1` |
| `example_tasks` | Örnek görev kimliği, alım ve teslim ID’leri, öncelik | Farklı uçlar, mevcut kimlikler ve uygun roller |
| `approach_clearance_m` | m, yaklaşma merkezinin ihtiyatlı fiziksel yarıçapı | 30 × 18 m profilinde 0,45 m. Dolu raster hücresine değen veya çevre dışına çıkan zarf reddedilir |

Yeni isteğe bağlı alanlar bulunmayan eski profiller eski sözleşmeyle yüklenir. Alım/teslim bölgeleri çoğalabilir. Şarj ve park için birer bölge vardır. Şarj yuvası üst sınırı altıya çıkarılmıştır. Kaynak kimliği veya pozunu paylaşan iki kayıt reddedilir.

Doğrulayıcı ve SDF/PGM üreticisi aynı raster fonksiyonunu kullanır. Yaklaşma çemberi yalnız merkezin hücresine karşı değil, değdiği bütün hücrelere karşı sınanır. Nav2 kabulü ayrıca çalışan iki global costmap’te bütün yaklaşma merkezlerinin 0 maliyetli olmasını arar. Statik uygunluk hareketli robotlar için kaynak veya trafik rezervasyonu oluşturmaz. [Ölçümler ve doğrulama sınırları](validation/c5/warehouse-30x18-validation-2026-11-11.md)

## Fiziksel model doğrulama sınırı

11 Kasım C5 Aşama 1.2’de gerçek Fortress collision modeli, etkin diff-drive açıklığı ve Nav2 güvenli yarıçapı ayrıca ölçüldü. Filo batarya model adının veya nominal Burger görselinin fiziksel geometri kanıtı olmadığı; kalan pickup/lokalizasyon ve paralel görev regresyonu [raporda](archive/validation/c5/c5-stage1-2-physical-localization-2026-11-11.md) açıklanır. Bu çalışma C1 şemasına yeni alan veya config Apply onayı eklemez.
