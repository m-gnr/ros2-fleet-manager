# C5 Sistem sekmesi — 3 Aralık 2026

Kapsam: sağ paneldeki Sistem sekmesi ve tarayıcı içi bağlantı ölçümleri ([tasarım](../../design/c5-3d-operations.md#sistem-sekmesi--3-aralık-2026)). Yalnız frontend değişti; backend, IDL ve snapshot şeması değişmedi. Sekme açıkken mevcut salt okunur `/api/health` ucu periyodik çağrılır.

## Komutlar

`frontend/` içinde:

```bash
npx tsc --noEmit
C5_UI_PORT=20381 C5_API_PORT=20382 C5_BROWSER_TEST_DIR=<geçici dizin> npx playwright test tests/dashboard.spec.ts --reporter=line
```

## Sonuç

- TypeScript denetimi: geçti.
- `tests/dashboard.spec.ts`: 34/34 geçti. Yeni test, 250 ms aralıkla görüntü gönderen ve her görüntüde ROS saatini 125 ms ilerleten sahte akışla: bağlantı durumu, `/api/health` gidiş-dönüşünün ölçülmesi, görüntü boyutu ve görev satırı, gerçek zaman oranının ≈0,5 çıkması, robot oturumunun doğrulandı görünmesi; iki sıranın atlanması ve sayılması; bir robotun `BLOCKED` olunca kilitli görünmesi, açıklama notu ve günlük kaydı; `product_unavailable` sonrası "ürün verisi kesildi/geri geldi" kayıtları ve bunun yeniden bağlanma sayılmaması; soket kapanınca yeniden bağlanma sayısının 1 olması ve "bağlantı kapandı / yeniden bağlandı" kayıtları; ilk bağlantı kaydı ve başlıktaki uyarı sayısı.
- Python testleri bu adımda çalıştırılmadı; backend değişmedi.

## Canlı deneme

Kullanıcı 3 Aralık 2026'da bu sekmeleri canlı demoda denediğini bildirdi. Komut, senaryo ve çıktı bu kayda eklenmedi; aşağıdaki maddeler bu nedenle kayıtlı kanıt açısından açık kalır.

## Doğrulanmayanlar

- Canlı demo (Gazebo, Nav2, Fleet Manager) ile çalıştırılmadı; gerçek zaman oranı, TF hızı ve gecikmeler gerçek yük altında ölçülmedi.
- Görüntü yaşı iki saatin farkıdır; ayrı makinelerde saat kayması bu değeri bozar.
- Mobil genişlikte Sistem sekmesi için ayrı test yok.
