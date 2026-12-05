# C5 dolu alım ve bırakma noktalarında bekleme

5 Aralık 2026. 30 × 18 m depo demosu, 1,50 şasi ölçeği ve 0,45 m Nav2 ayak izi. **B2 hatası kullanıcı oturumunda doğrulandı. Yeni akışın canlı kabulü henüz yapılmadı.**

## Gözlenen koşu

`c5-demo-20261205T123142Z-6f25b4efb6fc` oturumunda Beta ve ardından Alpha için aynı `pick_B2 → pick_C2` görevleri gönderildi. Simülasyon saati 58,31 sn iken Beta'nın Gazebo merkezi (6,218, 2,631) konumundaydı. B2 hedefi (6,0, 2,5) merkeze 0,254 m uzaktı. Alpha'nın planlayıcısı aynı hedefe iki kez rota üretemedi. Davranış ağacı Alpha'nın `FollowPath` hedefini iptal etti ve dış `NavigateToPose` hedefi abort oldu. Alpha `NAV2_ABORTED` ile FAILED oldu. Beta, B2 alımını 60,63 sim-s'de bitirdi ve taşımasını tamamladı. Bu oturumda gözlemci `UNSAFE_CONTACT` kaydetmedi.

Beta, 69,11 sim-s'de B2 merkezinden 0,90 m'den fazla uzaklaştı. Ham kanıt oturumun `live/simulation.log` dosyasında 999–1009. satırlarda, `live/ros.jsonl` dosyasında 4188–4207 ve 4999. satırlarda ve `live/executor_robot_beta.log` dosyasında 12–20. satırlardadır. Bu koşu eşzamanlı hedef doluluğunu gösterir. Boyutun etkisi için karşılaştırmalı koşu yapılmadı.

## Uygulanan davranış

Depo profili, katalogdaki alım ve bırakma koordinatlarını Nav2 davranış ağacına aktarır. Nav2 yaklaşma ve planlama döngüsünden önce aynı fiziksel konum kaynağındaki güncel robot pozlarını denetler. Başka bir robotun ayak izi hedefi kaplıyorsa mevcut takip düğümü durdurulur ve bekleme boyunca yeni hareket hedefi gönderilmez. Planlayıcı hata döndürdüğünde de hedef doluluğu bir kez daha kontrol edilir. İki robotun merkezi de hedef bölgesindeyse hedefe daha yakın olan, ölçüm 1 mm içinde eşitse filo profili sırasındaki ilk robot ilerleme önceliği alır.

Doluluğa neden olan robotun merkezi, hedef çevresindeki iki robotun ayak izi yarıçapları toplamının dışına çıkmalıdır. Nokta güncel Gazebo pozlarıyla açık görüldüğünde ve gelen robotun güncel odometrisi duruşu gösterdiğinde aynı `NavigateToPose` hedefi yeniden planlanır. Bekleme en çok 30 simülasyon saniyesi veya 60 monotonik saniye sürer. Süre aşımında mevcut terminal hata akışı kullanılır. Yeni koşuda beklenen gözlem sırası `FLEET_TRANSFER_WAIT`, ardından `FLEET_TRANSFER_CLEAR` ve aynı dış hedefin sonucu. Alım, bırakma, beklerken iptal, süre aşımı ve güncelliği kaybolan poz için canlı kabul açık.

## Statik doğrulama

`ros2-fleet-c5-validation:humble-fortress` imajında yalnız `fleet_nav2_escape` paketi, izole bir konteynerde `colcon build --base-paths /workspace/ros2_ws/src/fleet_nav2_escape --cmake-args -DBUILD_TESTING=OFF` ile derlendi. Bir paket başarıyla tamamlandı. Davranış ağacı XML'i ve Mermaid SVG'si ayrıştırıldı. `git diff --check` temiz. Bu değişiklik için test veya yeni canlı demo koşusu çalıştırılmadı.

[Davranış ağacı](../../../config/navigate-to-pose-escape.xml) · [Kurtarma diyagramı](../../diagrams/README.md#14-failed--error-ve-operatör-kurtarma)
