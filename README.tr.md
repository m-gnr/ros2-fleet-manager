# ROS 2 Fleet Manager

[English](README.md) · **Türkçe**

Headless ROS 2 simülasyonunda çok sayıda otonom mobil robotu yöneten filo yönetim sistemi. Alım → teslim görevlerini öncelik, rota uzunluğu ve batarya enerjisine göre atar. Robotları kendiliğinden şarja veya parka yönlendirir ve bütün filoyu canlı bir 3D web panelinde gösterir.

![30 × 18 m depoda üç robot görev yürütüyor. Gözlemlenen Nav2 rotaları robot rengiyle çizilir.](assets/screenshots/tasks-tr.png)

> Ekran görüntüleri 4 Aralık 2026'da `./scripts/start_demo.sh` ile yapılan canlı koşudan alındı: üç TurtleBot3, Gazebo Fortress, Nav2/AMCL ve görev API'si ile gönderilen sekiz görev. Kayıt: [README ekran görüntüsü koşusu](docs/validation/c5/readme-screenshots-2026-12-04.md).

## İçindekiler

- [Öne çıkanlar](#öne-çıkanlar)
- [Ekran görüntüleri](#ekran-görüntüleri)
- [Mimari](#mimari)
- [Katmanlar arası iletişim](#katmanlar-arası-iletişim)
- [Algoritmalar](#algoritmalar)
- [Teknolojiler](#teknolojiler)
- [Klasör yapısı](#klasör-yapısı)
- [Kurulum ve çalıştırma](#kurulum-ve-çalıştırma)
- [Konfigürasyon](#konfigürasyon)
- [Geliştirme durumu](#geliştirme-durumu)
- [Testler ve doğrulama](#testler-ve-doğrulama)
- [Kapsam ve sınırlar](#kapsam-ve-sınırlar)
- [Yol haritası](#yol-haritası)
- [Dokümantasyon](#dokümantasyon)

## Öne çıkanlar

**Uygulanmış ve canlı simülasyonda sınanmış**

- **Config'den türeyen filo:** tek dosya ([`config/fleet.yaml`](config/fleet.yaml) veya yanındaki bir profil) robotları, namespace'leri, pozları, haritayı, Nav2 parametrelerini, batarya modellerini ve istasyonları tanımlar. JSON Schema ve Pydantic dosyayı doğrular; robot düğümleri bu dosyadan üretilir. Yeni robot yalnız config değişikliğidir.
- **Görev kuyruğu:** HIGH → MEDIUM → LOW. Aynı sınıfta atanabilir görevler geliş sırasıyla (FIFO) çalışır. Uygun robotu olmayan görev o turda atlanır ve kuyruğu tıkamaz.
- **Robot seçimi:** alıma gerçek Nav2 rotası en kısa olan robot seçilir. Eşitlikte en uzun süredir boşta olan, sonra robot ID'si sırası gelir. Robot, batarya enerjisi (Wh) yolculuğun tamamını ve şarja dönüşü karşılıyorsa seçilir.
- **Güvenli preemption:** yeni HIGH görev, LOW/MEDIUM görevi yalnız alımdan önce, robot yüksüzken ve görev başına en fazla iki kez kesebilir. Kesme yalnız Nav2 iptali teyit edip odometri güncel ve robot durmuşken sayılır.
- **Robot başına Executor:** alım → yükleme → teslim → boşaltma adımlarını `NavigateToPose` ile yürütür. Robotun fiziksel durumunun tek otoritesi Executor'ın `RobotStatus` yayınıdır.
- **Robot başına Battery Simulator:** simülasyon zamanını kullanır. Sürüş metre başına, bekleme ve yükleme saniye başına enerji tüketir. Şarj için robotun istasyonda, duruşta ve dock temasında olması gerekir.
- **Şarj ve park:** enerjisi düşük robot şarja gider; şarj sırasında önce SoC'si en düşük robot hizmet alır. Diğer robotlar en yakın boş rezerve parka döner. Her istasyonun tek sahibi vardır ve fiziksel ayrılma teyit edilmeden boşa düşmez.
- **Transaction'lı SQLite Outbox:** tek consumer; durum, rezervasyon, işlenmiş olay ve giden komutu tek transaction'da kaydeder. Ağ gönderimi commit sonrasında yapılır.
- **Navigasyon kurtarma:** geçici `FollowPath` abort'unda robot önce bekler ve yeniden planlar; gerekirse bir kez denetlenmiş kısa kaçış hareketi yapar. `PeerRobotLayer` ile diğer robotlar her robotun costmap'lerinde engel olarak görünür.
- **3D operasyon paneli:** React + Three.js. Canlı depo sahnesi ROS TF pozlarını, gözlemlenen Nav2 rotalarını ve isteğe bağlı costmap katmanını gösterir. Görevler, robotlar, istasyonlar, sistem sağlığı, ROS, kurulum ve ayarlar sekmeleri vardır. Panel Türkçe ve İngilizce kullanılabilir.

**Kısmi veya planlanan:** tek kök Compose ile nihai üç servisli dağıtım (`simulation` / `backend` / `frontend`), config Apply API'si, üçüncü robotun canlı eklenmesi ve iki robotlu takas. Bkz. [Geliştirme durumu](#geliştirme-durumu).

## Ekran görüntüleri

| Görev sırasında genel görünüm | Costmap katmanı (üstten) |
|---|---|
| ![Robot kartları, istasyon yuvaları, aktif görevler ve son sonuçlarla genel görünüm](assets/screenshots/overview-tr.png) | ![Üretilmiş statik harita ve inflation katmanıyla üstten görünüm](assets/screenshots/costmap-en.png) |
| **Sistem sağlığı** | **Başlangıç: üç robot parkta boşta** |
| ![WebSocket bağlantısı, gecikme, snapshot boyutu, gerçek zaman oranı ve robot bağlantıları](assets/screenshots/system-en.png) | ![Parkta üç robot ve görev oluşturucu](assets/screenshots/idle-start-en.png) |

Yan paneller (aynı koşu, İngilizce arayüz):

| Görev ayrıntısı | Robotlar | İstasyonlar | ROS | Sistem | Kurulum | Ayarlar |
|---|---|---|---|---|---|---|
| ![Tamamlanan görev: 3 dk 19 sn, 9,3 Wh, izlenen rota](assets/screenshots/panel-task-detail-en.png) | ![Batarya ve durumla robot listesi](assets/screenshots/panel-robots-en.png) | ![Şarj istasyonları ve park rezervasyonu](assets/screenshots/panel-stations-en.png) | ![ROS düğümleri, action sunucuları ve topic'ler](assets/screenshots/panel-ros-en.png) | ![Bağlantı sağlığı ve gecikme](assets/screenshots/panel-system-en.png) | ![Yalnız tarayıcıda çalışan robot taslağı](assets/screenshots/panel-setup-en.png) | ![Dil, tema, sahne ve hakkında](assets/screenshots/panel-settings-en.png) |

- **Görev ayrıntısı;** gerçek süreyi, harcanan enerjiyi (Wh ve SoC), kalibrasyonsuz taşıma tahminini ve izlenen rotayı planlanan uzunlukla birlikte gösterir.
- **Kurulum** sekmesi yalnız tarayıcıda çalışan bir önizlemedir. `fleet.yaml` dosyasına yazmaz, Fleet Manager'a hiçbir şey göndermez.

## Mimari

Onaylı hedef **üç servistir**. Robot düğümleri config'den robot başına üretilir; robot başına Compose servisi yoktur.

```mermaid
flowchart LR
  subgraph FE["frontend"]
    UI["React + Three.js<br/>3D operasyon paneli"]
  end
  subgraph BE["backend"]
    API["FastAPI<br/>REST + WebSocket"]
    FM["Fleet Manager<br/>tek consumer"]
    DB[("SQLite<br/>durum + Outbox")]
    BR["Salt okunur TF / Path köprüsü"]
  end
  subgraph SIM["simulation (robot başına, config'den)"]
    EX["Robot Executor"]
    NAV["Nav2 + AMCL"]
    BAT["Battery Simulator"]
    GZ["Gazebo Fortress (headless)<br/>bridge + Map Server"]
  end
  UI <-->|"HTTP / WebSocket"| API
  API -->|"görev gönderme / iptal<br/>(yerel soket)"| FM
  FM -->|"commit sonrası snapshot"| API
  FM <--> DB
  FM <-->|"ROS 2 / DDS<br/>action, topic, servis"| EX
  FM -->|"ComputePathToPose"| NAV
  EX -->|"NavigateToPose"| NAV
  NAV <--> GZ
  GZ -->|"/clock, odometri, dock teması"| BAT
  BAT -->|"BatteryState"| EX
  NAV -->|"TF, plan"| BR
  BR --> API
```

| Katman | Sahip olduğu | Sahip olmadığı |
|---|---|---|
| **Fleet Manager** ([`backend/fleet_manager`](backend/fleet_manager)) | Kuyruk, robot seçimi, sahiplik, istasyon rezervasyonu, preemption, SQLite + Outbox | Robotu sürmek; ikinci fiziksel durum makinesi |
| **Robot Executor** ([`ros2_ws/src/fleet_robot_executor`](ros2_ws/src/fleet_robot_executor)) | Nav2 ile alım/yükleme/teslim/boşaltma, fiziksel `RobotStatus`, iptal teyidi | Görev seçimi, kaynak sahipliği |
| **Battery Simulator** ([`ros2_ws/src/fleet_battery_simulator`](ros2_ws/src/fleet_battery_simulator)) | Tüketim ve şarjın tek otoritesi | Fiziksel dock teması olmadan şarj |
| **Nav2 eklentileri** ([`fleet_perception`](ros2_ws/src/fleet_perception), [`fleet_nav2_escape`](ros2_ws/src/fleet_nav2_escape)) | `PeerRobotLayer` costmap eklentisi; bekleme/yeniden planlama/kaçış davranış ağacı düğümleri | Filo çapında trafik denetimi |
| **Panel backend'i** ([`backend/dashboard`](backend/dashboard)) | Salt okunur snapshot, WebSocket akışı, doğrulanmış görev girişi, ROS izleme | Domain kararı veya SQLite yazımı |
| **Panel** ([`frontend`](frontend)) | 3D sahne, operatör görünümleri, görev oluşturucu | DDS erişimi; yalnız HTTP/WS konuşur |
| **Config** ([`fleet_config`](fleet_config), [`config`](config)) | Şema, Pydantic modelleri, dosya ve anlam denetimleri | Çalışma zamanı durumu |

## Katmanlar arası iletişim

### Uçtan uca görev akışı

```mermaid
sequenceDiagram
  autonumber
  participant UI as Panel
  participant API as FastAPI
  participant FM as Fleet Manager
  participant DB as SQLite / Outbox
  participant EX as Robot Executor
  participant NAV as Nav2
  participant BAT as Battery Simulator
  UI->>API: POST /api/tasks (alım, teslim, öncelik)
  API->>FM: SUBMIT_TASK (yerel soket)
  FM->>DB: görevi kuyruğa al (tek transaction)
  FM->>NAV: ComputePathToPose (rota uzunluğu, önbellekli)
  FM->>DB: atama + epoch + Outbox komutu (aynı transaction)
  FM->>EX: ExecuteTask (task_id, epoch, UUID)
  EX->>NAV: NavigateToPose → alım, sonra teslim
  BAT-->>EX: BatteryState (Wh, SoC, damga)
  EX-->>FM: RobotStatus (durum, faz, sıra, oturum) + feedback
  EX-->>FM: sonuç (SUCCEEDED, completed_epoch)
  FM->>DB: COMPLETED + park/şarj rezervasyonu + NavigateToStation
  FM-->>API: commit sonrası snapshot
  API-->>UI: WebSocket güncellemesi
```

### Arayüzler

ROS arayüzleri [`interfaces/fleet_interfaces`](interfaces/fleet_interfaces) altındadır:

| Arayüz | Tür | Yön | Amaç |
|---|---|---|---|
| `ExecuteTask` | action | FM → Executor | Tek taşıma: `task_id`, `assignment_epoch`, alım/teslim pozları, öncelik. Sonuç gerçek `completed_epoch` taşır. |
| `NavigateToStation` | action | FM → Executor | Rezerve şarj istasyonuna veya parka gitmek. |
| `RobotStatus` | topic | Executor → FM | Fiziksel durum, faz, yük, poz, batarya Wh/SoC, `status_seq`, `publisher_session_id`. |
| `BatteryState` | topic | Battery Sim → Executor | Ölçülen enerji ve ölçüm damgası. |
| `DockLease` | topic | FM → Battery Sim | Hangi dock'un hangi robota ait olduğu; şarj bu kayıt olmadan başlamaz. |
| `ClearRobotError` | servis | FM → Executor | Beklenen epoch ile açık operatör kurtarması. |
| `ControlBattery` | servis | panel test aracı → Battery Sim | İsteğe bağlı, varsayılan kapalı ([tasarım](docs/design/c5-battery-simulation-control.md)). |
| `NavigateToPose`, `ComputePathToPose` | Nav2 action | Executor / FM → Nav2 | Sürüş ve rota uzunluğu sorgusu. |

Web uçları ([`backend/dashboard/api.py`](backend/dashboard/api.py)): `GET /api/fleet`, `/api/robots`, `/api/tasks`, `/api/stations`, `/api/task-catalog`, `/api/warehouse-layout`, `/api/warehouse-costmap`, `/api/ros`; `POST /api/tasks`, `POST /api/tasks/{id}/cancel`, `GET /api/tasks/{id}/trace`; WebSocket `/ws/fleet` ve `/ws/ros/echo`. Yazma istekleri panelin kendi origin'inden, JSON olarak ve geçerli filo oturumuyla gelmelidir.

### Katmanlar arası güvenlik kuralları

- **Kimlik denetimi:** sonuç yalnız `task_id`, `assignment_epoch`, goal UUID ve gerçek `completed_epoch` birlikte eşleşirse kabul edilir. Eski sonuç yeni atamayı kapatamaz.
- **Sıralı durum:** yayıncı `status_seq` değerini her oturumda 1'den başlatır; eski veya tekrarlanan sıra reddedilir. `publisher_session_id` değişirse yeni atama ve kaynak bırakma kilitlenir. Temiz veritabanı fiziksel reset kanıtı değildir.
- **Zaman aşımları:** 2 sn'den eski `RobotStatus` **STALE** sayılır, 5 sn'de uyarı verilir. İletişim zaman aşımı görevi kendiliğinden FAILED yapmaz. Ağ süreleri monotonik saatle, fiziksel süreler Gazebo `/clock` ile ölçülür.

## Algoritmalar

Tam katalogda 18 temel akış ve deneysel trafik akışları bulunur. Her akışın düzenlenebilir Mermaid kaynağı, SVG çıktısı ve uygulama durumu vardır: [docs/diagrams](docs/diagrams/README.md).

### Görev kabulü ve robot seçimi

```mermaid
flowchart TD
  T["TICK veya yeni görev"] --> Q["Kuyruğu sırala: HIGH → MEDIUM → LOW,<br/>sonra orijinal created_at"]
  Q --> N{"Sıradaki görev"}
  N --> I{"Güncel telemetrili<br/>IDLE robot var mı?"}
  I -- evet --> R["Alıma Nav2 rota uzunluğu<br/>(asenkron, önbellekli)"]
  R --> E{"Kullanılabilir Wh ≥ E_required?"}
  E -- evet --> P["En kısa rota;<br/>eşitlik → en uzun IDLE → robot ID"]
  P --> A["Atama + Outbox ExecuteTask<br/>tek transaction"]
  E -- "hayır / planner başarısız" --> S["Bu turda atla;<br/>görev kuyrukta kalır"]
  I -- hayır --> H{"Görev HIGH mı?"}
  H -- evet --> V["Kesilecek görev ara"]
  H -- hayır --> S
  S --> N
```

- Aging ve ağırlıklı maliyet fonksiyonu yoktur. Planner başarısız olursa **düz çizgi (Euclidean) yedeği yoktur**; görev kuyrukta kalır.

### Enerji modeli

Enerji Wh, mesafe m, tüketim Wh/m, güç W birimindedir.

```text
E_required = k · (L(mevcut → alım) + L(alım → teslim))
           + k · L(teslim → en yakın güvenli şarj)
           + E_margin

kullanılabilir enerji = kalan Wh − acil rezerv
```

- `k` robot modelinin Wh/m tüketimidir; `L` gerçek Nav2 rota uzunluğudur.
- Battery Simulator sürüşte `k · Δs`, bekleme ve yüklemede `P · Δt / 3600` düşer; süreler `/clock` ile ölçülür.
- Örnek batarya değerleri **kalibrasyonsuzdur** ([C1 belgesi](docs/configuration-c1.md)). Ekran görüntüsü koşusunda bir görev 9,4 Wh tahmine karşı 9,3 Wh harcadı. Bu tek gözlemdir, kalibrasyon değildir.

### Güvenli preemption

```mermaid
flowchart LR
  H["Yeni HIGH görev,<br/>IDLE robot yok"] --> C{"Kurban LOW/MEDIUM,<br/>alımdan önce, yüksüz,<br/>kesilme < 2?"}
  C -- hayır --> W["HIGH kuyrukta bekler"]
  C -- evet --> X["Outbox CANCEL_TASK"]
  X --> K{"Nav2 STATUS_CANCELED<br/>+ güncel odometri<br/>+ sıfır hız?"}
  K -- evet --> P["Sonuç PREEMPTED →<br/>kurban kuyruğa döner (sayaç +1),<br/>HIGH atanır"]
  K -- "doğal başarı / abort" --> R["Gerçek sonuç korunur"]
  K -- belirsiz --> B["Blokaj: yeni atama yok"]
```

- Çalışan HIGH görev kesilmez; yükleme ve yüklü fazlar da korunur.
- Operatör, HIGH olmayan görevi alımdan önce aynı teyitli yoldan iptal edebilir. Bu iptal kesilme sayacını artırmaz ([karar](docs/decisions/c5-operator-task-cancel-2026-12-03.md)).

### Robot durumları

```mermaid
stateDiagram-v2
  [*] --> IDLE
  IDLE --> EXECUTING_TASK: ExecuteTask
  state EXECUTING_TASK {
    [*] --> MOVING_TO_PICKUP
    MOVING_TO_PICKUP --> LOADING
    LOADING --> MOVING_TO_DROPOFF
    MOVING_TO_DROPOFF --> UNLOADING
  }
  EXECUTING_TASK --> RETURNING_TO_PARK: bitti, enerji yeterli
  EXECUTING_TASK --> RETURNING_TO_CHARGE: bitti, enerji düşük
  EXECUTING_TASK --> IDLE: kesildi / iptal
  RETURNING_TO_PARK --> IDLE
  RETURNING_TO_CHARGE --> CHARGING: dock + duruş + temas
  CHARGING --> IDLE: %80 (veya karşılanabilir görev için erken)
  EXECUTING_TASK --> ERROR: terminal Nav2 hatası
  ERROR --> IDLE: ClearRobotError (yüksüz, duruşta, doğru epoch)
```

### Şarj, park ve hata

- **Şarj sırası:** önce SoC'si en düşük robot, eşitlikte geliş sırası. Normal hedef %80'dir. Yer açmak için robot şarjdan zorla çıkarılmaz. Enerjisi bekleyen görevi karşılıyorsa robot erken ayrılabilir; bekleyen yoksa %100'e kadar kalabilir.
- **Görev sonrası:** enerji düşükse robot şarja gider. Değilse en yakın boş rezerve parka, o yoksa güvenli bekleme alanına gider; son çare olarak güvenli duruş yapıp operatör alarmı verir. Park dönüşü her görev için kesilebilir.
- **Hata:** taşıma sırasında terminal Nav2 hatası görevi FAILED, robotu ERROR yapar. Otomatik retry veya yeniden atama yoktur. İşgal edilen kaynak operatör `ClearRobotError` çalıştırana kadar BLOCKED kalır.

### Navigasyon kurtarma ve robot farkındalığı

- **Bekleme ve yeniden planlama:** etkin `FollowPath` abort'undan sonra depo davranış ağacı robot sırasına göre kaydırılmış 3–5 sim-sn bekler ve aynı hedefe yeniden planlar; en fazla iki kez.
- **Kaçış:** robot hâlâ ilerleyemiyorsa bir kez kısa kaçış hareketi yapabilir. Hareket iki costmap, robotun SDF ayak izi, diğer robotların Gazebo pozları ve duruş teyidiyle denetlenir. Ardından robot asıl hedefe yeniden planlar. ([Doğrulama](docs/validation/c5/traffic-recovery-2026-11-26.md))
- **PeerRobotLayer:** diğer robotların ayak izini her robotun yerel ve global costmap'ine işleyen Nav2 eklentisidir. Demo başlatıcısında açıktır. Bu bir farkındalık katmanıdır; filo çapında çarpışmasız trafik denetimi değildir.

### SQLite Outbox ve tek consumer

```mermaid
flowchart LR
  CB["ROS callback'leri<br/>API girişi<br/>zamanlayıcılar"] -->|"olaylar"| Q["Olay kuyruğu"]
  Q --> C["Tek consumer"]
  C -->|"tek transaction:<br/>durum + rezervasyon +<br/>işlenmiş olay + Outbox"| DB[("SQLite WAL")]
  DB --> S["Outbox gönderici<br/>(commit sonrası)"]
  S -->|"retry: aynı komut, görev,<br/>epoch, UUID ve yük"| ROS["ROS 2 action / servis"]
```

- Teslim en az bir kezdir; ağda exactly-once garantisi yoktur. Executor duplicate kayıtlarını senaryo boyunca bellekte tutar. Restart komutları kendiliğinden yeniden oynatmaz. ([Outbox sözleşmesi](docs/design/c3-2-sqlite-outbox.md))

## Teknolojiler

| Alan | Teknolojiler |
|---|---|
| Robotik | ROS 2 Humble (rclpy, C++ eklentileri), Nav2 + AMCL, Gazebo Fortress (headless, OGRE2/EGL yazılım render), Cyclone DDS, TurtleBot3 modeli |
| Backend | Python 3, Pydantic, FastAPI, Uvicorn, WebSockets, SQLite (WAL) |
| Frontend | TypeScript 5.9, React 19, Three.js + React Three Fiber, Zod, Vite 7, Playwright |
| Konfigürasyon | YAML, JSON Schema, Pydantic doğrulayıcı ve CLI |
| Çalışma ortamı | Docker / Docker Compose (doğrulama katmanları); kayıtlı canlı koşular Apple Silicon linux-arm64 container'larındadır |

## Klasör yapısı

```text
backend/fleet_manager/   Domain çekirdeği, tek consumer, SQLite/Outbox, ROS 2 adaptörleri
backend/dashboard/       Snapshot, REST/WebSocket, görev girişi, ROS izleme
frontend/                React + Three.js operasyon paneli (Türkçe ve İngilizce)
fleet-visualizer/bridge  Salt okunur ROS TF / Path köprüsü
fleet_config/            Paylaşılan filo doğrulayıcı ve CLI
ros2_ws/src/             Executor, Battery Simulator, Nav2 kaçışı, algılama, gözlemci
interfaces/              Ürün IDL'i (fleet_interfaces) ve ayrı DDS probe paketi
config/                  fleet.yaml, depo profilleri, şema, haritalar, BT XML
scripts/                 Demo başlatıcı ve canlı test çalıştırıcıları
docker/                  Dockerfile'lar ve doğrulama Compose katmanları
tests/                   Host ve ROS otomatik testleri
docs/                    Kararlar, tasarımlar, diyagramlar ve tarihli doğrulama raporları
assets/                  README ekran görüntüleri
```

## Kurulum ve çalıştırma

### Önkoşullar

- Docker Desktop ve projenin ROS 2 Humble / Fortress doğrulama image'ı ([Compose kılavuzu](docker/compose/README.md)).
- [`requirements-c1.txt`](requirements-c1.txt) kurulu Python 3; tercihen depo kökündeki `.venv`.
- Node.js 20.19+ veya 22.12+. `frontend/` içinde bir kez `npm ci` çalıştırın.
- Google Chrome. Varsa başlatıcı paneli orada açar.

### Üç robotlu depo demosu

Depo kökünden:

```bash
./scripts/start_demo.sh
```

- Başlatıcı boş bir ROS domain ID'si ve boş loopback portları seçer. Gazebo, Nav2/AMCL, üç Executor, üç Battery Simulator, Fleet Manager, API ve köprüyü tek container'da başlatır.
- AMCL, Nav2, TF, API ve Vite hazır olunca `READY` ve panel adresini yazar.
- Robotlar parkta boşta başlar. Görevleri paneldeki görev oluşturucudan gönderin.
- `Ctrl+C` Vite'ı ve container'ı düzgünce kapatır.
- Python yorumlayıcısı şu sırayla seçilir: `C5_PYTHON`, sonra `.venv/bin/python`, sonra `python3`.
- Ayrıntılar: [başlatıcı kaydı](docs/validation/c5/start-demo-launcher-2026-11-17.md).

### Config doğrulama ve host testleri

```bash
export PYTHONPATH=.:backend:ros2_ws/src/fleet_robot_executor:ros2_ws/src/fleet_battery_simulator
```

```bash
python3 -m fleet_config config/fleet.warehouse-30x18.yaml
```

```bash
python3 -m pip install pytest -r requirements-c1.txt -r requirements-c5-test.txt
```

```bash
python3 -m pytest -q -rs tests/ ros2_ws/src/fleet_robot_executor/test
```

ROS 2, Gazebo veya çalışan panel gerektiren testler düz host'ta atlanır; atlanan test başarı sayılmaz. Canlı ve ROS test komutları ilgili [doğrulama raporlarındadır](docs/validation/README.md).

## Konfigürasyon

- Tek düzenlenebilir filo kaynağı [`config/fleet.yaml`](config/fleet.yaml); demo [`fleet.warehouse-30x18.yaml`](config/fleet.warehouse-30x18.yaml) profilini kullanır.
- Ayrı `stations.yaml` yoktur.
- Alanlar ve birimler [docs/configuration-c1.md](docs/configuration-c1.md) belgesindedir. [Şema](config/fleet.schema.json), [doğrulayıcı](fleet_config/) ve bu belge birlikte değişir.
- Port ve DDS domain ID'si config'den değil, ortam değişkeninden gelir.
- 1, 2 veya 3 robotlu config doğrulaması canlı hot-add veya üç robot performans kanıtı değildir.

## Geliştirme durumu

| Aşama | Kod | Kanıt ve sınır |
|---|---|---|
| C1 Konfigürasyon | Doğrulayıcı, şema, CLI | 1/2/3 robot sözleşme testleri; Apply API yok |
| C2 Executor | Executor + ürün IDL'i | Tarihsel tek robot canlı koşusu, 7/7 senaryo |
| C3 Fleet Manager | Domain, Outbox, ROS adaptörleri, iki robot test altyapısı | Tarihsel canlı rapor 10/10; statik incelemede açık farklar ([inceleme](docs/validation/organization/organization-validation-2026-10-26.md)) |
| C4 Batarya ve istasyonlar | Tüketim, telemetri, şarj/park yönlendirmesi, fiziksel şarj | İki robotlu uçtan uca kabul ([C4 kontrol listesi](docs/validation/c4/c4-acceptance-2026-11-06.md)) |
| C5 Panel ve demo | FastAPI/WebSocket, 3D panel, görev girişi, operatör iptali, sekiz sekme, üç robot başlatıcısı | Canlı üç robot koşuları ve fixture tarayıcı testleri; bazı sekmeler yalnız fixture ile sınandı ([dizin](docs/validation/README.md)) |
| Deneysel trafik | Permit protokolü, native sıfır hız kapısı, sağlık veto'su | Varsayılan kapalı; hareketli fren kabulü yok ([T3C-2A](docs/validation/c5/c5-t3c2a-preparation-2026-11-25.md)) |
| Nihai dağıtım | Üç servisli kök Compose | **Planlanan**, test edilmedi |

## Testler ve doğrulama

Güncel ve nihai kayıtlar, komutları ve sınırlarıyla [docs/validation](docs/validation/README.md) altındadır. Eski aşama raporları ve ham kanıtlar (C1–C4.4, DDS, simülasyon aşamaları, ara C5 ve deneysel trafik koşuları) değiştirilmeden [arşivde](docs/archive/validation/README.md) tutulur. Öne çıkanlar:

- **C4.5;** gerçek Wh ile robot atamasını, batarya telemetri kesintisini, iki robotun aynı dock'u devretmesini ve şarj sonrası gerçek HIGH preemption'ı birleştirdi ([rapor](docs/validation/c4/c4-5-validation-2026-11-06.md)).
- **FollowPath kaçışı:** canlı Beta–Gamma karşılaşmasında Gamma 0,271 m uzaklaştı, yeniden planladı ve aynı yüklü görevi sıfır Gazebo temasıyla tamamladı ([rapor](docs/validation/c5/followpath-clearance-2026-11-26.md)).
- **Bekleme ve yeniden planlama:** kontrollü takılmanın ardından robot bekledi, yeniden planladı ve aynı görevi tamamladı ([rapor](docs/validation/c5/traffic-recovery-2026-11-26.md)).
- **README ekran görüntüsü koşusu (4 Aralık 2026):** görev API'si ile iki turda sekiz görev (iki HIGH, bir MEDIUM, beş LOW) gönderildi. Sekizi de kesilme veya hata olmadan `COMPLETED` oldu ve robotlar parka döndü ([kayıt](docs/validation/c5/readme-screenshots-2026-12-04.md)).

Bu sonuçlar tarihseldir; bazı başarısız koşular bilerek korunur. AMCL ofset testi 1 geçti / 1 kaldıdır. İki ve üç robot kanıtı daha büyük ölçeği, dar koridorda deadlock olmamasını veya nihai üç servisli dağıtımı kanıtlamaz.

## Kapsam ve sınırlar

- **MVP:** en az iki robot, bağımsız Nav2/AMCL, robot başına Executor ve Battery Simulator, görev/şarj/park yönetimi, SQLite Outbox ve web paneli. Video aktarılmaz; panel ROS verisini çizer.
- **Genişletilmiş kapsam:** üçüncü robotun canlı eklenmesi, web'den senaryo başlatma ve iki robot arasında takas.
- **Kapsam dışı:** fiziksel robotlar, küresel çarpışmasız trafik veya dar koridor çözümü, otomatik palet, elektriksel şarj arızaları, çoklu aktif Fleet Manager ve canlı manager çökmesi sonrası otomatik devam. Beklenen kurtarma senaryo reset'idir.

## Yol haritası

1. Katalog görev akışının Executor ve Battery ile birlikte canlı uçtan uca kabulü.
2. Nihai üç servisli Compose dağıtımı (`simulation`, `backend`, `frontend`).
3. Config yaşam döngüsü: `running_revision` / `desired_revision` / `pending_revision` ve `POST /api/config/apply`.
4. Genişletilmiş kapsam: dinamik üçüncü robot ve robot takası.

## Dokümantasyon

- [Dokümantasyon haritası](docs/README.md) · [Proje bağlamı](docs/project-context.md) · [Ajan kuralları](AGENTS.md)
- [Nihai mimari kararlar (PDF)](docs/ROS2_Fleet_Manager_Nihai_Mimari_Kararlar_2026-10-23.pdf) · [Karar kayıtları](docs/decisions/README.md) · [Teknik tasarımlar](docs/design/README.md)
- [Diyagram kataloğu](docs/diagrams/README.md) · [Doğrulama raporları](docs/validation/README.md) · [Arşivlenmiş raporlar](docs/archive/validation/README.md) · [Önceki README (v2.x arşivi)](docs/archive/readme-v2.x.md)

## Lisans

[Apache-2.0](LICENSE)
