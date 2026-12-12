# Main Finder

League of Legends'a yeni başlayanların kendilerine uygun "main" şampiyonu bulmasına yardım eden ücretsiz bir web uygulaması.
*A free web app that helps new League of Legends players find a main champion.*

## Nasıl çalışır?
1. **Oyun tarzı testi**: kısa kişilik soruları sınıfını bulur (Nişancı, Dövüşçü, Tank, Büyücü, Suikastçı, Destek).
2. **Mini oyunlar**: kendi şampiyonunu tasarla, düello hikâyesi ve serbest arena; tarzını (normal saldırı / yetenek) ve zorluk seviyeni belirler.
3. **Rol ve koridor**: her koridorun sorumluluklarına dair sorularla sana uyan iki rolü bulur.
4. **Kişisel tercihler**: görünüş ve tema tercihleri.
5. **Sonuç**: sana en uygun 3 şampiyon ve nedenleri.

## Site bölümleri
- **Ana sayfa**: test, şampiyon arama ve rehberlere giriş.
- **Şampiyonlar** (`#/champions`, `#/champion/<Id>`): her şampiyonun yetenekleri; seçilen şampiyonlarda yeni başlayanlar için önerilen rünler, eşyalar, sihirdar büyüleri, yetenek sırası ve ipuçları. Öneriler `data/builds.js` dosyasındadır.
- **Rehberler** (`#/guides`): koridorlar ve roller, minyon kesme, görüş. Metinler `data/guides.js` dosyasındadır.

10 dil desteklenir. Hesap veya kişisel veri istemez; ilerleme yalnızca tarayıcında (localStorage) tutulur.

## Veri
Şampiyon bilgileri ve görselleri Riot Games'in herkese açık [Data Dragon](https://developer.riotgames.com/docs/lol#data-dragon) servisinden alınır. Sınıf, rol, zorluk eşleştirmeleri ve sorular bu projenin kendi yorumudur.

## Yasal not
Main Finder isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

Uygulama ücretsizdir ve Riot Games'in [Legal Jibber Jabber](https://www.riotgames.com/en/legal) fan içeriği kurallarına uygun şekilde yayınlanır.
