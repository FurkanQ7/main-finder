# Main Finder

League of Legends'a yeni başlayanların kendilerine uygun "main" şampiyonu bulmasına yardım eden ücretsiz bir web uygulaması.
*A free web app that helps new League of Legends players find a main champion.*

**Site:** https://main-finder.vercel.app

## Nasıl çalışır?
1. **Oyun tarzı testi**: kısa kişilik soruları sınıfını bulur (Nişancı, Dövüşçü, Tank, Büyücü, Suikastçı, Destek).
2. **Mini oyunlar**: kendi şampiyonunu tasarla, düello hikâyesi ve serbest arena; tarzını (normal saldırı / yetenek) ve zorluk seviyeni belirler.
3. **Rol ve koridor**: her koridorun sorumluluklarına dair sorularla sana uyan iki rolü bulur.
4. **Kişisel tercihler**: görünüş ve tema tercihleri.
5. **Sonuç**: sana en uygun 3 şampiyon ve nedenleri.

## Site bölümleri
- **Ana sayfa**: teste ve bölümlere giriş, şampiyon arama, son yama özeti.
- **Main'ini bul** (`#test`): yukarıdaki test.
- **Şampiyonlar** (`#champions`, `#champion-<Id>`): 173 şampiyonun tanıtımı, kostümleri, yetenekleri, meta rünleri, eşyaları, yetenek sırası, counterları ve duruma göre eşyalar (`data/builds.js`, `data/counters.js`).
- **Eşleşme** (`#compare-<Sen>-<Rakip>`): kendi şampiyonun ve rakibin için avantajlar, dikkat edilecek yetenekler, maç içi plan ve eşya önerisi.
- **Tier listesi** (`#tiers`): her koridor ve elo için güç sıralaması (`data/tiers.js`, her yama güncellenir).
- **Yama notları** (`#patch`): son yamada güçlenen ve zayıflayan şampiyonlar (`data/patch.js`).
- **Oyunlar** (`#games`): Günlük Meydan Okuma (`#daily`) ve Draft Koçu Oyunu (`#draft`).
- **Buildlerim** (`#builds`): kendi buildini oluştur ve tarayıcında sakla.

7 dil desteklenir (İngilizce, Türkçe, İspanyolca, Portekizce, Fransızca, Rusça, Korece). Hesap veya kişisel veri istemez; ilerleme yalnızca tarayıcında (localStorage) tutulur.

## Veri
Şampiyon bilgileri ve görselleri Riot Games'in herkese açık [Data Dragon](https://developer.riotgames.com/docs/lol#data-dragon) servisinden alınır. Sınıf, rol, zorluk eşleştirmeleri ve sorular bu projenin kendi yorumudur.

## Yasal not
Main Finder isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

Main Finder was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.

Uygulama ücretsizdir ve Riot Games'in [Legal Jibber Jabber](https://www.riotgames.com/en/legal) fan içeriği kurallarına uygun şekilde yayınlanır.
