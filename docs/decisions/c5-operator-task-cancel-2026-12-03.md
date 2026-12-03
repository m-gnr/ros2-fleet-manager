# C5 — Operatör görev iptali karar kaydı (3 Aralık 2026)

Durum: **ONAYLANDI** (kullanıcı, 3 Aralık 2026). Uygulama ve otomatik testler aynı değişiklikte; canlı demoda uçtan uca iptal **HENÜZ TEST EDİLMEDİ**.

## Bağlam

Operatör, verdiği taşıma görevini yük alınmadıysa iptal edebilmek istedi. Kodda bu hak yoktu; `CANCELED` durum adı vardı ama hiçbir yol üretmiyordu. Executor iptal isteğini yalnız alıma giderken (`PHASE_MOVING_TO_PICKUP`), yüksüz ve HIGH olmayan görevde kabul eder ([C3.3.1](c3-3-1-executor-safety-decisions-2026-10-24.md), `state_machine.py`). Preemption aynı Outbox `CANCEL_TASK` → Executor teyidi → `PREEMPTED` sonucu yolunu kullanır ve görevi sayaç artırarak kuyruğa döndürür ([C3 kararları](c3-fleet-manager-decisions-2026-10-24.md)).

## Seçenekler

1. Yalnız kuyruktaki görevi iptal etmek. Atanmış görev için işe yaramaz.
2. Preemption yolunu operatör niyetiyle yeniden kullanmak; HIGH hariç. IDL ve Executor değişmez.
3. Executor'a gerekçeli ayrı operatör iptali eklemek; HIGH da iptal edilebilir. IDL, Executor testleri ve overlay derlemesi gerekir.

## Seçilen yol: seçenek 2

| Görev durumu | Davranış |
|---|---|
| Kuyrukta, HIGH değil, inceleme beklemiyor | Tek transaction'da kuyruktan çıkar, `CANCELED` olur |
| Atandı/yürütülüyor, HIGH değil; robot `PHASE_MOVING_TO_PICKUP`, yüksüz, oturumu bloke değil; bekleyen preemption veya iptal yok | Görevde `operator_cancel_requested` işaretlenir, Outbox `CANCEL_TASK` üretilir |
| Yükleme, yüklü taşıma, boşaltma, HIGH, inceleme bekleyen, preemption sürüyor | Reddedilir; arayüzde düğme kilitlidir |

- İptal kabul yanıtı yeterli değildir. Görev yalnız eşleşen terminal `STATUS_PREEMPTED` sonucuyla `CANCELED` olur; bu sonuç Executor'da Nav2 `STATUS_CANCELED`, güncel odometri ve sıfır hız teyidinden sonra gelir.
- Operatör iptali kesilme sayacını artırmaz, görevi kuyruğa döndürmez, otomatik yeniden atama yapmaz. Robot, tamamlanan görevdeki gibi park dönüşü kuralına girer.
- Executor iptali reddederse (`accepted=false`) bayrak kalkar, görev sürer.
- İptal sürerken doğal `SUCCEEDED` veya `FAILED` gelirse gerçek sonuç korunur.
- Operatör iptali bekleyen robot preemption kurbanı seçilmez.
- Görev başına `cancellable` ve `cancel_pending` snapshot alanları backend'de hesaplanır; arayüz kural tahmin etmez.
- Web girişi `POST /api/tasks/{task_id}/cancel`; aynı oturum çiti ve tek consumer olay döngüsü (`OPERATOR_CANCEL`) kullanılır.

## Gerekçe

Executor'ın mevcut güvenlik kuralları zaten "yük alınmadıysa" koşulunu uygular; aynı fiziksel teyit yolu yeniden kullanılır ve IDL değişmez. HIGH görevin operatör iptali ayrı bir Executor/IDL işi olarak açık kalır (**ÖNERİ**, seçenek 3).
