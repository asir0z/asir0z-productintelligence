# Rating Consistency — Sonraki En Küçük Deterministik Dilim

Öneri: **answered question count + history**.

`answeredQuestions` gerçek Amazon/Apify payload'ında bulunuyor ve önceki dilimde
`answered_questions` Evidence olarak normalize edildi. En küçük güvenli devam:

1. `answered_question_count` deterministic metric'i ekle.
2. Yalnızca non-negative integer Evidence değerini AVAILABLE kabul et.
3. Mevcut numeric diff/history motorunda count delta ve unavailable gap üret.
4. En az iki capture olmadan velocity, demand veya trend causation iddiası
   üretme.
5. Artışı customer demand, conversion veya opportunity olarak yorumlama;
   yalnızca source count movement olarak sun.
6. Mevcut fixture'larda `3 → 5` hareketini offline integration testiyle doğrula.

Ertelenenler:

- Web rating/question UI: web gerçek core report API yüzeyine bağlandığında.
- Distribution consistency finding/recommendation: domain threshold ve kullanıcı
  kararı olmadan otomatik risk üretme.
- Researchhub/clientapp yorumlama veya action contract'ı: **ABSENT / kapsam dışı**.
