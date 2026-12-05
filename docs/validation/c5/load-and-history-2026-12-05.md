# C5 yük durumu ve görev geçmişi — 5 Aralık 2026

Kapsam: Görevler sekmesinde yük rozeti ve alım → teslim hattı, 3D sahnede yüklü robot etiketi, robot ekranında bölünmüş durum rozeti, Görevler geçmişinde başlangıç/bitiş/süre ve en son biten üstte sıralama ([tasarım](../../design/c5-3d-operations.md#yük-durumu-ve-görev-geçmişi--5-aralık-2026)). Yalnız frontend değişti; backend, IDL ve snapshot değişmedi.

## Komutlar

Depo kökünden, `frontend/` içinde:

```bash
npx tsc --noEmit
npm run build
C5_UI_PORT=5191 C5_API_PORT=8191 C5_BROWSER_TEST_DIR=<geçici dizin> npx playwright test
C5_UI_PORT=5191 C5_API_PORT=8191 C5_BROWSER_TEST_DIR=<geçici dizin> npx playwright test -g "tasks tab with queue" --repeat-each 16
```

## Sonuç

- TypeScript denetimi ve üretim derlemesi: geçti.
- `tests/dashboard.spec.ts` içindeki iki teste eklenen doğrulamalar:
  - Görevler sekmesi: yürütülen satırda `Yüklü` rozeti ve yüklü yarıda hat; geçmişin bitiş zamanına göre sırası (`web-done-2` 300 sn, `web-done` 292 sn, damgasızlar sonda); `00:40` başlangıç, `04:52` bitiş, `8 sn önce`; geçmiş satırında görev kimliğinin olmaması.
  - Robotlar sekmesi: görevdeki yüklü robotta `GörevdeYüklü` bölünmüş rozeti ve halkadaki kutu işareti; görevde olmayan robotta bölünmüş rozet olmaması. Bu testteki robot önceden `CHARGING` durumundaydı ama `loaded: true` taşıyordu; yeni kural yükü yalnız görevdeyken gösterdiği için fixture `EXECUTING_TASK` yapıldı.
- Tam Playwright koşusu (son): 46/46 geçti.
- Kararsız test: "tasks tab with queue" testi bir tam koşuda ve dört tekrarlı bir koşuda birer kez, görev gönderme adımında (`Reddedildi` durum metni) zaman aşımıyla kaldı. Ardından 8 ve 16 tekrarlı koşuların hepsi geçti (24/24). Değişmemiş HEAD kopyası aynı testte 8/8 geçti. Neden belirlenmedi; değişiklik form koduna dokunmuyor.
- Görsel kontrol: geçici bir Playwright betiğiyle katalog noktaları, iki yürütülen görev (yüklü/yüksüz) ve sahte TF ile Görevler, Robotlar, robot ayrıntısı ve 3D sahne ekran görüntüleri alındı ve incelendi; betik depoya eklenmedi.

## Doğrulanmayanlar

- Canlı demo (Gazebo, Nav2, Fleet Manager, Executor `is_loaded`) ile çalıştırılmadı; veriler fixture'dır.
- Koyu tema ve mobil genişlik için ayrı test veya ekran görüntüsü yok.
- Saatler simülasyon saatidir; duvar saati gösterimi seçilmedi ve uygulanmadı.
