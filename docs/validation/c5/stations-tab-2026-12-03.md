# C5 İstasyonlar sekmesi — 3 Aralık 2026

Kapsam: sağ paneldeki İstasyonlar sekmesi ve Genel görünüm istasyon şeridinden sekmeye geçiş ([tasarım](../../design/c5-3d-operations.md#i̇stasyonlar-sekmesi--3-aralık-2026)). Yalnız frontend değişti; backend, IDL ve snapshot şeması değişmedi.

## Komutlar

`frontend/` içinde:

```bash
npx tsc --noEmit
C5_UI_PORT=20381 C5_API_PORT=20382 C5_BROWSER_TEST_DIR=<geçici dizin> npx playwright test tests/dashboard.spec.ts --reporter=line
```

## Sonuç

- TypeScript denetimi: geçti.
- `tests/dashboard.spec.ts`: 33/33 geçti. Yeni test: dört sekme; başlıkta serbest/toplam; tür başına özet; gruplar ve sıraları; şarj olan robotun SoC değeri ve durum etiketleri; ayrıntıda SoC ölçeri, kalan enerji, şarj sırası notu, poz ve minimap'teki diğer istasyon işaretleri; robot adından Robotlar sekmesine geçiş; Genel görünüm şeridinden blokeli istasyonun açılması, blokeli açıklaması ve park/bekleme istasyonunda şarj bölümünün olmaması; listeye dönüş. Görev rota minimap'i ortak çizime taşındıktan sonra görev ayrıntısı testi de geçti.
- Yeni istasyon taslağı (aynı test, 33/33 içinde): etiket ve önizleme notunun olmaması, kaydet düğmesinin olmaması, tür seçimi, virgüllü ondalık, sayı olmayan alan uyarısı ve çizim yapılmaması, minimap'te taslak işaretinin türü ve diğer istasyonlar, raf üstü ve depo sınırı dışı uyarıları, kapatınca alanların temizlenmesi ve hiçbir GET dışı isteğin gönderilmemesi.
- Robotlar sekmesi testi bağlantı kurulduktan sonra ölçüm yapacak şekilde düzeltildi; bu, şarj olan robotun satırında yük bilgisinin gizlendiği hatayı ortaya çıkardı ve hata giderildi.
- Python testleri bu adımda çalıştırılmadı; backend değişmedi.

## Canlı deneme

Kullanıcı 3 Aralık 2026'da bu sekmeleri canlı demoda denediğini bildirdi. Komut, senaryo ve çıktı bu kayda eklenmedi; aşağıdaki maddeler bu nedenle kayıtlı kanıt açısından açık kalır.

## Doğrulanmayanlar

- Canlı demo (Gazebo, Nav2, Fleet Manager) ile çalıştırılmadı; veriler Playwright fixture'ıdır.
- Mobil genişlikte İstasyonlar sekmesi için ayrı test yok.
