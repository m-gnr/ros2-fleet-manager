# C5 İngilizce dil desteği — 4 Aralık 2026

Kapsam: Ayarlar sekmesindeki dil seçiminin İngilizceyi etkinleştirmesi; bütün panel metinlerinin sözlüğe taşınması ve sayı/saat biçiminin dile göre seçilmesi ([tasarım](../../design/c5-3d-operations.md#ayarlar-sekmesi--4-aralık-2026)). Bu kayıt [Ayarlar sekmesi kaydının](settings-tab-2026-12-04.md) devamıdır; o kayıttaki "English devre dışı" sonucu artık geçerli değildir.

Değişen dosyalar yalnız frontend'dedir:

- Yeni: `i18n.ts`, `i18n/en.ts`.
- Metinleri `t()` ile sarılanlar: `App.tsx`, `Operations.tsx`, `Overview.tsx`, `RobotsPanel.tsx`, `TasksPanel.tsx`, `TaskDetail.tsx`, `TaskComposer.tsx`, `TaskTrace.tsx`, `StationsPanel.tsx`, `SystemPanel.tsx`, `RosPanel.tsx`, `SettingsPanel.tsx`, `ScenePanel.tsx`, `BatterySimulation.tsx`, `batteryControl.ts`, `useFleet.ts`, `linkMonitor.ts`, `presentation.ts`, `scene/Scene.tsx`, `scene/camera.ts`, `scene/operationPoints.ts`.
- `presentation.ts` içine dile göre yüzde biçimi (`percentLabel`) eklendi. Sabit `tr-TR` saat biçimleri ve elle yazılan ondalık virgüller kaldırıldı.
- Testler: `tests/dashboard.spec.ts`.

Backend, IDL, config ve snapshot şeması değişmedi.

## Komutlar

`frontend/` içinde:

```bash
npx tsc --noEmit -p .
npx vite build --outDir <geçici dizin> --emptyOutDir
C5_UI_PORT=20381 C5_API_PORT=20382 C5_BROWSER_TEST_DIR=<geçici dizin> npx playwright test tests/dashboard.spec.ts tests/battery-control.spec.ts --reporter=line
C5_UI_PORT=20381 C5_API_PORT=20382 C5_BROWSER_TEST_DIR=<geçici dizin> npx playwright test tests/visualize-v1.spec.ts tests/warehouse-profile.spec.ts --reporter=line
```

## Sonuç

- TypeScript denetimi: geçti. `en` sözlüğünde karşılığı olmayan bir `t()` anahtarı derlemeyi durdurur; dönüşüm sırasında eksikler bu yolla bulundu.
- Üretim derlemesi: geçti. Yalnız mevcut büyük paket uyarısı var.
- `tests/dashboard.spec.ts` ve `tests/battery-control.spec.ts`: 38/38 geçti. Var olan Türkçe testler metin değişikliği olmadan geçti.
  - Ayarlar testi English seçeneğinin artık etkin olduğunu sınar.
  - Yeni İngilizce testi:
    - Varsayılan Türkçe biçimi: yüzde işareti önde.
    - English seçimi yeniden yükleme olmadan uygulanır ve `<html lang="en">` olur.
    - Yedi sekme adı İngilizcedir; Ayarlar bölümleri ve Hakkında değerleri İngilizcedir (`512 KB · 2.2 s · 2/s`).
    - Sistem sekmesinde yüzde işareti sonradır.
    - Robotlar, Görevler, İstasyonlar ve Sistem sekmeleri İngilizce başlık veya düğmeyle açılır.
    - Kayıtta `language: "en"` tutulur ve yeniden yüklemede İngilizce kalır.
    - Türkçeye dönüşte sekme adları, `<html lang="tr">` ve `2,2 sn` biçimi geri gelir.
    - Hiç GET dışı istek yapılmaz.
- Testte bulunan sapma: dönüşüm, batarya test kartındaki geri okuma değerlerini (`72.50%`) dile göre yuvarlıyordu ve `battery-control.spec.ts` bunu yakaladı. Bu değerler test kanıtı olduğu için eski iki ondalıklı biçimde bırakıldı; yalnız yüzde işaretinin yeri dile uyar.
- `tests/visualize-v1.spec.ts` ve `tests/warehouse-profile.spec.ts`: 7/7 geçti.
- İngilizce Ayarlar ve Sistem ekran görüntüleri incelendi; taşma veya kesilme görülmedi.
- Python testleri çalıştırılmadı; backend değişmedi.

## Doğrulanmayanlar

- Canlı demoda denenmedi.
- Bütün ekranlar İngilizce olarak tek tek görsel kontrolden geçmedi. Uzun İngilizce metinlerin dar sütunlarda (mobil genişlik, robot tablosu) taşması ayrıca sınanmadı.
- Çeviriler anadili İngilizce olan biri tarafından gözden geçirilmedi.
- Bazı metinler çevrilmez:
  - Backend hata ayrıntıları ve ROS echo hataları Türkçe kalır.
  - Olay anında kaydedilen metinler kayıt anındaki dilde kalır: bağlantı olayları, gönderme ve batarya sonuçları.
  - Bellekte tutulan 3D sahne bileşenleri dil değişince bir sonraki görüntüyle güncellenir. Bağlantı yokken sahne üzerindeki eski metin kalabilir; bu durum test edilmedi.
- `scene/presentation.ts` ve `scene/operationPoints.ts` içindeki kullanılmayan Türkçe etiketler (`freshnessLabels`, `schematicLabel`, `pointStyle.name`) ekranda görünmediği için çevrilmedi.
