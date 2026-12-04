# C5 — Geçici sıkışmada bekleme ve yeniden planlama

26 Kasım 2026. Normal üç robotlu 30 × 18 m depo profili. **DOĞRULANDI** — kontrollü geçici ilerleyememe sonrasında aynı görev tamamlandı.

## Kullanıcı oturumundaki hata zinciri

`c5-demo-20261126T100720Z-4a7cf4ef11b1` oturumunda Alpha, `pick_C2` alımını tamamladıktan sonra yüklü olarak `delivery-01` noktasına ilerliyordu. DWB bütün 419 yörüngeyi `BaseObstacle` nedeniyle reddetti. Etkin `FollowPath` abort oldu. Eski ağaç hemen 0,30 m’lik bir çıkış denedi. Çıkış denetleyicisi `global lethal/unknown footprint` nedeniyle hız üretmedi ve iç hedef sonlandı. Üst `NavigateToPose` da abort verince görev `FAILED`, Alpha `ERROR` oldu. Beta ve Gamma aynı nokta çiftindeki görevlerini tamamladı. Ham kayıtlar oturumun `live/simulation.log` ve `live/executor_robot_alpha.log` dosyalarındadır.

## Uygulanan akış

1. Etkin ana `FollowPath` terminal `ABORTED` verdiğinde Nav2'nin `Wait` davranışı hareket komutu vermeden bekler. Filo sırasına göre döngüsel olarak 3, 4 ve 5 simülasyon saniyesi kullanılır. Böylece farklı robotların ilk yeniden planı aynı ana yığılmaz.
2. Ağaç mevcut `NavigateToPose` için alım, teslim veya istasyon hedefini yeniden planlar. Bekleme ve yeniden planlama turu en çok iki kez uygulanır. Humble `FollowPath` sonucu ayrıntılı neden taşımadığından bekleme koluna giriş için doğrulanmış hareket abort'u gerekir.
3. Rota hâlâ yürütülemiyorsa ve bir ana takip abort'u kayıtlıysa mevcut eklenti bir kez yakın çıkış arar. Gerekli güncel sensörler, fiziksel duruş, costmap açıklığı ve kaçış kilidi çıkış hareketini sınırlar. Çıkış doğrulanırsa asıl hedefe dönülür ve en çok iki bekleme daha uygulanabilir.
4. Alım veya teslim sürerken görev, epoch, yük ve `ExecuteTask` kimliği korunur. Yürütme tamamlanamayıp üst Nav2 hedefi terminal abort verdiğinde mevcut `FAILED` / `ERROR` yolu işletilir.

Kurtarma robotun mevcut hedefiyle sınırlıdır. Aynı depo ağacını kullanan lojistik istasyon hareketleri de bu akışı kullanır.

[Davranış ağacı](../../../config/navigate-to-pose-escape.xml) · [Kurtarma diyagramı](../../diagrams/README.md#14-failure-operator-recovery) · [Önceki fiziksel kaçış kanıtı](followpath-clearance-2026-11-26.md) · [Humble Wait kaynak kodu](https://github.com/ros-navigation/navigation2/blob/humble/nav2_behaviors/plugins/wait.cpp).

## Üç robotlu görev tekrarı

Ayrı `c5-demo-20261126T105152Z-543e5bcebaf5` oturumunda üç `MEDIUM pick_C2 → delivery-01` görevi normal API üzerinden oluşturuldu. Alpha, Beta ve Gamma görevlerini sırasıyla 143,850 / 163,945 / 171,740 sim-s’de tamamladı. Üç sonuçta da gerçek `completed_epoch=1` döndü. Ürün gözlemcisi sıfır `UNSAFE_CONTACT` kaydetti. Denetleyici bu tekrarda sıkışma nedeniyle terminal abort üretmedi ve bekleme kolu tetiklenmedi.

## Kontrollü geçici ilerleyememe

`c5-demo-20261126T110105Z-816acb7bbbdf` oturumunda Alpha'ya `HIGH pick_C2 → delivery-01` görevi gönderildi. Nav2 hız sınırı 0,001 m/s iken gerçek denetleyici `Failed to make progress` ile iç `FollowPath` `179f6f5b380e8668be5e20863084c972` hedefini abort etti. Prob hız sınırını kaldırdı.

| Ölçüm | Sonuç |
|---|---|
| Bekleme başlangıcı | 34,960 sim-s, aynı takip UUID'siyle `FLEET_TRAFFIC_WAIT`. |
| Fiziksel duruş | Beklemede 35,000–37,905 sim-s aralığında 32 Gazebo poz örneğinde ilk konuma uzaklık 1 mm’nin altında kaldı. |
| Yeniden planlama | 38,075 sim-s’de ilk yeni plan, (13,500, 1,500) m → asıl alım (6,000, −0,750) m. Aynı alım `NavigateToPose` UUID'si `a7b46583-177d-48da-8332-634366a17fd1`. |
| Görev sonucu | Alım ve teslim Nav2 hedefleri başarılı. Aynı görev `web-678008f0-a71a-465b-aa4a-b3df2edc0af7`, aynı `ExecuteTask` `24ebb016-c629-447d-b8c3-0a6881c86c69` ve gerçek `completed_epoch=1` ile 128,300 sim-s’de `COMPLETED`. |
| Son durum | Gazebo gözlemcisinde sıfır `UNSAFE_CONTACT`. Alpha park dönüşüne başladı. API son kontrolde üç robot için canlı telemetri verdi. |

Kontrollü koşu ilk beklemeden sonra rotaya döndü. Yeni akışın iki bekleme hakkını tüketmesi ve geri çekilmeye geçmesi bu koşuda canlı sınanmadı.

## Regresyon

Filo doğrulayıcısı üç robot için geçti. Host seçkisi 151/151, Humble Executor ROS seçkisi 20/20 ve native kaçış geometrisi CTest seçkisi 1/1 geçti. Canlı başlatıcının overlay derlemesi üç paketi tamamladı. `git diff --check` geçti.

[Komutlar ve ham kanıt yolları](traffic-recovery-commands-2026-11-26.md).
