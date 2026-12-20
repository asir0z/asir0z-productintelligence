# Rating Polarization — Sonraki En Küçük Dilim

Öneri: **aggregate rating ile dağılımdan hesaplanan weighted mean tutarlılığı**.

Kapsam:

1. Yalnızca `rating` ve `rating_distribution` AVAILABLE olduğunda weighted
   mean hesapla.
2. Provider bucket'larının yuvarlanmış yüzde olduğunu hesaba katan açık bir
   tolerans bandı tanımla ve boundary testleri ekle.
3. Sonucu deterministic `rating_distribution_consistency` metriği olarak
   üret; unavailable/gap semantiğini koru.
4. Tutarsızlığı fraud/authenticity iddiasına dönüştürme; yalnızca source-field
   consistency sinyali olarak sun.
5. Mevcut diff/history motorunu yalnızca numeric veya categorical değer gerçekten
   zamansal anlam taşıyorsa kullan.

Şimdilik ertelenenler:

- `answered_questions` için hız/trend: en az iki güvenilir capture sonrası
  mevcut history altyapısına eklenebilir.
- Web rating UI: web gerçek core report API'sine bağlandığında doğal rapor
  yüzeyinde ele alınmalı.
- Researchhub/clientapp yorumlama/aksiyon sözleşmeleri: **ABSENT / bu mission dışında**.
