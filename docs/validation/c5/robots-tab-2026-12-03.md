# C5 Robotlar sekmesi — 3 Aralık 2026

Kapsam: sağ paneldeki Robotlar sekmesi, Genel görünümden robot ayrıntı kartının kaldırılması ve katlanabilir bölümlerin açık başlaması ([tasarım](../../design/c5-3d-operations.md#robotlar-sekmesi--3-aralık-2026)). Yalnız frontend değişti; backend, IDL ve snapshot şeması değişmedi.

## Komutlar

`frontend/` içinde:

```bash
npx tsc --noEmit
C5_UI_PORT=20381 C5_API_PORT=20382 C5_BROWSER_TEST_DIR=<geçici dizin> npx playwright test tests/dashboard.spec.ts --reporter=line
```

## Sonuç

- TypeScript denetimi: geçti.
- `tests/dashboard.spec.ts`: 32/32 geçti. Yeni test: sekme şeridinde üç sekme; robot listesinde robot başına başarılı/iptal/başarısız sayıları ve yük; snapshot'ta gösterilmeyen görev notu; ayrıntıda SoC ölçeri, görev karnesi (yürütme ve enerji toplamlarının kapsam notuyla), başarılı görev ortalaması, son görevlerin bitiş zamanına göre sırası, TF durumu; katlanabilir bölümlerin açık başlaması; Genel görünümde ayrıntı kartının artık açılmaması ve kutucuğa tıklayınca Robotlar sekmesinde ayrıntının açılması. Eski robot kartına dayanan testler aynı kontrolleri Robotlar sekmesindeki ayrıntı üzerinden yapacak şekilde güncellendi (3D sahne tıklaması, klavye seçimi, TF/plan durumu, istasyon sahipliği, telemetri yaşı, kaydırma).
- Python testleri bu adımda çalıştırılmadı; backend değişmedi.

## Canlı deneme

Kullanıcı 3 Aralık 2026'da bu sekmeleri canlı demoda denediğini bildirdi. Komut, senaryo ve çıktı bu kayda eklenmedi; aşağıdaki maddeler bu nedenle kayıtlı kanıt açısından açık kalır.

## Doğrulanmayanlar

- Canlı demo (Gazebo, Nav2, Fleet Manager) ile çalıştırılmadı; veriler Playwright fixture'ıdır.
- Mobil genişlikte Robotlar sekmesi için ayrı test yok.
