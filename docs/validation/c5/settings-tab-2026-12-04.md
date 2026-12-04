# C5 Ayarlar sekmesi — 4 Aralık 2026

Kapsam: sağ paneldeki yedinci sekme, tarayıcıya özel ayarlar ve koyu tema ([tasarım](../../design/c5-3d-operations.md#ayarlar-sekmesi--4-aralık-2026)). Yalnız frontend değişti: `settings.ts`, `SettingsPanel.tsx`, `build-info.d.ts` (yeni), `App.tsx`, `ScenePanel.tsx`, `TasksPanel.tsx`, `styles.css`, `vite.config.ts`, testler. Backend, IDL, config ve snapshot şeması değişmedi.

## Komutlar

`frontend/` içinde:

```bash
npx tsc --noEmit
npx vite build --outDir <geçici dizin> --emptyOutDir
C5_UI_PORT=20381 C5_API_PORT=20382 C5_BROWSER_TEST_DIR=<geçici dizin> npx playwright test tests/dashboard.spec.ts --reporter=line
```

## Sonuç

- TypeScript denetimi: geçti.
- Üretim derlemesi: geçti; paket derleme anındaki kısa commit'i içerir.
- `tests/dashboard.spec.ts`: 36/36 geçti. Sekme sayısını sınayan Robotlar testi yedi sekmeye güncellendi. Yeni test:
  - Başka sürümden kalan bozuk kayıt yok sayılır; varsayılanlar ve Genel görünüm açılır.
  - Dil: Türkçe seçili, English devre dışı, `<html lang="tr">`.
  - Hakkında: sürüm ve commit, backend oturumu, şema, görev girişi kapalı, ROS gözlemi 404 ile kapalı, batarya kontrolleri 401 ile açık, sınırlar.
  - Tema açık ve koyu (`data-theme`, kartın beyaz olmaması), yoğunluk sıkı, hareketi azalt.
  - Sahne: etiketler gizlenir; Nav2 planı, costmap ve düşük kalite anahtarları açık sahnede ayara uyar.
  - Açılış sekmesi Görevler ve yeni görev alanı açık; kayıt içeriği beklenen değerlerdir.
  - Yeniden yüklemede Görevler sekmesi, açık görev alanı, koyu tema ve sahne katmanları geri gelir.
  - Sıfırla kaydı siler ve varsayılanlara döner.
  - Hiç GET dışı istek yapılmaz.
- Açık temada hesaplanan renkler değişmedi: değişkenlerin açık değerleri eski sabit renklerdir. Bunu ayrıca sınayan görsel karşılaştırma testi yok; mevcut 35 test ve ekran görüntüleriyle kontrol edildi.
- Python testleri çalıştırılmadı; backend değişmedi.

## Doğrulanmayanlar

- Canlı demoda denenmedi.
- Koyu temada her ekranın (eski sayfa menüsündeki Robotlar/Görevler/İstasyonlar sayfaları, batarya simülasyonu) ayrı ayrı görsel kontrolü yapılmadı; yalnız Ayarlar ve Görevler sekmeleri ile sahne çevresi incelendi. Renk dönüşümü otomatik olduğundan bazı kontrastlar elle ayar isteyebilir.
- Sistem teması değişiminin canlı izlenmesi ve iki sekme arasında ayar eşitlenmesi (`storage` olayı) tarayıcı testinde sınanmadı.
- Mobil genişlik ve yüksek kontrast ayrıca test edilmedi.
