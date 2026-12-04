# C5 — Yüksüz alım sırasında koordineli trafik beklemesi

26 Kasım 2026. Taban `b3dcad94c18b505aac7e83ee4c0f1aec24686d60`.

**Canlı kabul geçmedi.** Güvenilir geçiş sırası için gereken kanıt elde edilemedi. Çalışma salt okunur tanıyla sınırlı kaldı. Fleet Manager ve Executor’ın hareket, iptal, görev sonucu ve hata davranışı mevcut akıştan devam eder.

## Referans karşılaşma

`/tmp/c5-demo-20261125T223923Z-00a4cb842196/live/ros.jsonl` kaydında Beta ve Gamma yaklaşık 358 sim-s’de yüksüz `MOVING_TO_PICKUP` fazında öteleme yapmayı bıraktı. Gazebo poz örneklerinde 358–384,4 sim-s boyunca ilk örneğe uzaklık Beta’da en fazla 0,59 mm, Gamma’da 1,46 mm idi. Bu sırada odometride sırasıyla 0,45 ve 0,40 rad/s açısal hız örnekleri var. En yakın eşleşen robot merkezleri 0,621 m aralıklıydı. Beta ve Gamma sonrasında `NAV2_ABORTED` ile `FAILED` oldu. İki dış sonuç sırasıyla gerçek epoch 4 ve 5 taşıdı. Bu kayıtta çalışan denetleyicinin rotası ve o rotayla aynı andaki peer işaretleri bulunmuyor.

## Normal GUI ile soğuk başlangıç

`c5-demo-20261125T230139Z-c86e1df262ce` oturumunda Chrome formundan üç `pick_A1 → packing_1` (`HIGH`) görevi gönderildi. Üçü de HTTP 201 aldı. Gazebo kayıtlarında 270–316,4 sim-s aralığında Beta ve Gamma’nın örneklenen en küçük merkez mesafesi 0,637 m idi. Pencere boyunca aynı çerçeve ve zaman damgasına sahip güncel katman/costmap eşleşmelerinde Beta’nın yerel gridinde Gamma’nın merkezi 52, Gamma’nınkinde Beta’nın merkezi 47 kez `100` değeriyle görüldü. Bu sayı robotların birbirini engellediği yönü veya geçiş açıklığını ölçmez.

Beta yüksüz alımda `NAV2_ABORTED` oldu (312,910 sim-s, dış UUID `493a86b8-d985-4dfe-9cd0-16190df8fa80`, epoch 1). Gamma alımı tamamladı ve yüklü teslim yolunda `NAV2_ABORTED` oldu (296,800 sim-s, dış UUID `72a2f3cd-3f6f-4ac1-9ee2-f5534222d4c0`, epoch 1). Alpha görevi tamamladı. Ürün temas gözlemcisi koşuda temas kaydetmedi. Beta–Gamma olayı burada iki yüksüz alım robotu kapsamına girmedi.

290–296,7 sim-s arasında aynı odom çerçevesinde ve en fazla 150 ms damga farkıyla eşleştirilen `transformed_global_plan` örneklerinde Gamma merkezine Beta rotasının en yakın uzaklığı 0,633 m (47 örnek), ters yönde 0,605 m (13 örnek) idi. Kullanılan iki çevrel yarıçapın toplamı 0,600 m. Bu karşılaştırma merkez çizgisi ile peer merkezi arasındaki mesafeyi ölçer. Costmap inflation, geçerli DWB yörüngesi ve fiziksel geçiş kararı için ayrıca kanıt gerekir.

## Referans hazırlık dizisinin tekrarı

`c5-demo-20261125T230938Z-84cde9e8df00` oturumunda ilk beş `pick_C2 → delivery-01` (`MEDIUM`) görevi Chrome formundan gönderildi. Alpha’nın ikinci alımı 142,920 sim-s’de, Beta’nın yüklü teslim sürüşü 144,800 sim-s’de `NAV2_ABORTED` oldu. Alpha ve Gamma birer teslimat tamamladı. Hazırlık dizisi kesildi ve hedeflenen `pick_A1 → packing_1` grubu gönderilmedi. Bu oturum gerçek Executor UUID eşlemesini ve kompakt rota/peer kaydını doğruladı. Kullanıcı testleri yeterli gördüğünde oturum kapatıldı.

## Eklenen tanı

- Executor, kabul edilen iç `NavigateToPose` handle’ının UUID’sini, dış `ExecuteTask` UUID’sini, görev/epoch, publisher oturumu, faz ve simülasyon zamanı ile birlikte `NAV2_GOAL_ACCEPTED` satırına yazar.
- `peer_awareness_probe.py --pickup-traffic`, mevcut katman raporu, gerçek costmap ve Gazebo pozlarına ek olarak Nav2 denetleyicisinin `received_global_plan`, `transformed_global_plan` ve `local_plan` geometrisini, üç action’ın UUID’li durum/feedback mesajlarını, `RobotStatus` ve odometriyi kaydeder. Rota çerçeveleri, kaynak damgası, son alınan `/clock` ve monotonik alım zamanı birlikte kaydedilir. Araç ROS abonelikleriyle çalışır.
- Stok `Path` mesajında `FollowPath` UUID’si alanı bulunmuyor. Zaman yakınlığı, rota ile UUID arasında kesin bağ kurmuyor. [T2’de doğrulanmış deneysel gözlemci](../../archive/validation/c5/c5-t2-product-child-2026-11-18.md) bu bağı ayrı sıfır hareket düzeneğinde kurar. Normal demoda tanımlı bir bekleme noktası için, duran robotun footprint’i yerinde kalsa bile ötekinin güncel rotasının açık kalacağı ve fiziksel olarak geçeceği de doğrulanmalıdır.

[Komutlar ve ham kanıt yolları](pickup-traffic-wait-commands-2026-11-26.md).
