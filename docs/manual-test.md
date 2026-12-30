# Ručná skúška v1.1

Kontrolný zoznam pred vydaním verzie 1.1. Automatické testy strážia čísla a obrazové body. Tu ide o to, čo vidí a počuje
človek: či sa pohyb páči, či sa dá text čítať a či sa s tým dobre robí. Popisky v aplikácii sú po anglicky a tu sú **hrubo**.

**Koľko to trvá:** časti 1 až 10 na počítači približne dve hodiny, časť 11 na telefóne asi pol hodiny pre každý. Export celej
skladby beží aj sám, takže popri ňom môžeš čítať ďalej, len s počítačom nič náročné nerob.

**Ak máš málo času**, sprav kroky označené ⭐. Je ich štrnásť a zaberú asi hodinu, z toho tri sú na telefóne. Najviac
záleží na
starom projekte (1.1, 1.3), troch návrhoch (4.2, 4.3), exporte celej skladby (7.3) a na telefóne (11.1, 11.2, 11.6).

**Ako značiť:** splnený krok odškrtni (`[x]`). Ak niečo nesedí, nechaj ho prázdny a napíš do poznámky, čo si videl.
Pomôže čas v skladbe, formát a názov fotky. Najlepšie je k tomu hneď uložiť zálohu projektu, pozri krok 1.4.

## 0. Príprava

Spusti aplikáciu v priečinku projektu a otvor <http://localhost:8000>:

```bash
python -m http.server 8000
```

Projekty patria k prehliadaču a adrese. Svoje staré projekty uvidíš iba v tom prehliadači a na tom porte, kde vznikli.

Po otvorení novej verzie obnov stránku cez Ctrl+Shift+R, aby v nej nezostali staré súbory.

**Skladby**

- [X] **A**: celá pieseň s textom, asi 3 až 5 minút, s jasným refrénom, ktorý je hlasnejší než sloha
- [X] **B**: pokojná skladba bez refrénu, napríklad klavír alebo ambient

**Fotky**

- [X] **F1** portrét na výšku, tvár blízko ľavého alebo pravého okraja
- [X] **F2** panoráma alebo veľmi široká krajina
- [X] **F3** veľmi svetlá alebo rušná fotka (sneh, dav, kvety)
- [X] **F4** malá fotka, najviac 500 bodov na šírku
- [X] **V** krátke video do pozadia, 5 až 20 sekúnd

Kde nájdeš ovládanie: hore prepni na **Studio**, potom **Adjust** → sekcia **Background**. Po nahratí fotky sa v nej objavia
voľby **Photo animation**, **Focus point** a ďalšie. Strihy sú na časovej osi dole.

## 1. Staré projekty

- [X] ⭐ **1.1** Klikni na **Projects** a otvor projekt z verzie 1.0, najlepšie s fotkou na pozadí a strihmi. Prehraj ho.
  **Uvidíš:** vyzerá ako predtým. Fotka stojí, **Photo animation** je **Off**, strihy a text sú na svojich miestach.
  - Poznámka:
- [X] **1.2** V ponuke ⋯ na karte projektu zvoľ **History** a pri staršej verzii **Restore as copy**.
  **Uvidíš:** otvorí sa kópia s príponou „restored“ s podobou z toho času. Pôvodný projekt sa nezmenil.
  - Poznámka:
- [X] ⭐ **1.3** V starom projekte zapni **Animate Image**, počkaj na **Saved locally** hore a obnov stránku.
  **Uvidíš:** projekt sa otvorí s animovanou fotkou. Text, časy riadkov aj strihy ostali.
  - Poznámka:
- [X] **1.4** V ponuke ⋯ zvoľ **Export .vbproject**. Zálohu potom otvor v inom prehliadači alebo v anonymnom okne cez
    **Projects** → **Import project**. (Vo verzii 1.0 sa záloha z tejto verzie neotvorí. Je to tak správne, napíše, že je
  novšia.)
  **Uvidíš:** rovnaký projekt aj s fotkou, obalom a históriou.
  - Poznámka:

## 2. Fotka a bod záujmu

Začni nový projekt so skladbou A a fotku nahraj cez **Upload background image**.

- [X] ⭐ **2.1** Nahraj F1 a v náhľade fotky pod **Focus point** klikni na tvár.
  **Uvidíš:** okolo bodu sú dva krúžky a výrez sa posunie tak, aby bola tvár vidno. Stmavené je to, čo sa do videa nezmestí.
  - Poznámka:
- [x] **2.2** V **Export** → **Format** prepni 9:16 a 16:9 a pozri si oba.
  **Uvidíš:** tvár je v oboch formátoch v zábere, žiadny nie je natiahnutý.
  - Poznámka:
- [x] **2.3** Stlač **Suggest from photo** a pusti skladbu.
  **Uvidíš:** text je na pokojnejšom mieste mimo tváre a prípadne dostane tieň. Zmení sa len po stlačení, nikdy sám.
  - Poznámka:
- [x] **2.4** Vyskúšaj ručne **Text position** (**Lower**, **Centre**, **Upper**, **Left**, **Right**) a **Shade behind
  text**.
  Prepni formát a vyber iné miesto.
  **Uvidíš:** každý formát si pamätá svoje. Text nevychádza z obrazu ani pri dlhom riadku.
  - Poznámka:standart a center su takmer to iste aspon pri mojom teste a neviem ci je to spravne ale zmena text position meni aj fotku (stale je tvar v focuse)
- [x] **2.5** Nahraj F3 a zopakuj **Suggest from photo**.
  **Uvidíš:** text sa dá čítať aj na svetlom pozadí. Ak je na zlom mieste, panel to pod voľbami povie.
  - Poznámka:
- [x] **2.6** V **Adjust** → **Visuals** vyber tému **Image**. Potom vymeň fotku.
  **Uvidíš:** farby sedia k fotke, ktorú práve vidno, a po výmene sa zmenia s ňou.
  - Poznámka:
- [x] **2.7** Skús nahrať ako pozadie súbor, ktorý prehliadač neotvorí, napríklad `.heic` z iPhonu.
  **Uvidíš:** doterajšia fotka zostane a pod prehrávačom je anglicky napísané, že sa súbor nedá prečítať.
  - Poznámka: Can’t read "XXX.html" as a picture here. Try a JPEG or PNG. - webp funguje taktiez

## 3. Animate Image a Image + Visualizer

- [x] ⭐ **3.1** S fotkou F1 zapni **Animate Image** a prehraj slohu, prechod do refrénu a refrén.
  **Uvidíš:** fotka sa pomaly blíži a kĺže, v refréne je najbližšie. Vizualizér tam nie je. Nič neskočí ani necukne.
  - Poznámka: spustil som skladbub linking park - numb no od 0:42 az do tretej minuty (outro) celu pasaz oznacilo ako chorus cize som nevidel velke zmeny
- [x] **3.2** Posúvaj **Movement amount** od 0 do 100 %.
  **Uvidíš:** pri 0 fotka stojí, pri 100 sa hýbe výrazne, ale tvár neodíde z obrazu a nikde sa neukáže prázdny okraj.
  - Poznámka:
- [x] ⭐ **3.3** Prepni na **Image + Visualizer**.
  **Uvidíš:** k tej istej pohyblivej fotke pribudne vizualizér. Pohyb fotky sa prepnutím nezmení.
  - Poznámka: funguje spravne ale afterglow vizualizer vyzera cudne ked je na pozadi fotka
- [x] **3.4** Vypni a zapni **Lyrics** v tej istej sekcii.
  **Uvidíš:** text zmizne a vráti sa s rovnakým časovaním. S ním sa prepína aj **Show lyrics** v záložke **Lyrics**.
  - Poznámka:
- [x] **3.5** Nahraj F2 (panorámu) a potom F4 (malú fotku). Pri každej skús **Fill** aj **Fit whole**.
  **Uvidíš:** pri **Fit whole** je vždy vidno celú fotku a okolo nej rozmazané pozadie. Malá fotka sa hýbe menej, aby nebola
  rozkockovaná.
  - Poznámka: pri malej fotke a fill som pohyb takmer nezaznamenal aj ked movement bol na 100%
- [x] **3.6** Zopakuj 3.1 so skladbou B.
  **Uvidíš:** pohyb je pokojný a nepôsobí náhodne ani bez refrénu.
  - Poznámka: to to zaradiolo sekcie az velmi trochu mozno nahodne, skladba bola Erik Satie - Gymnopédie No.1 co nema velmi refren a ani 7 verse ako je tam ale aspon je vidno zmenu pohybu
- [x] **3.7** Vypni **Custom background** a znova ho zapni.
  **Uvidíš:** bez fotky je späť bežný vizualizér a panel píše, na čo animácia čaká. So zapnutou fotkou sa vráti.
  - Poznámka:

## 4. Smart Create

S fotkou F1, bodom na tvári a zapnutým **Animate Image** otvor záložku **Style** a stlač **Smart Create**.

- [x] **4.1** Pozri si okno s návrhmi a klikaj na názvy častí skladby pod nimi.
  **Uvidíš:** **Cinematic**, **Dynamic** a **Minimal**, hrajú naraz to isté miesto. **Cinematic** je pomalý so svetlom,
  **Dynamic** reaguje na rytmus, **Minimal** takmer stojí. Všetky majú farby fotky.
  - Poznámka:
- [x] ⭐ **4.2** Pri **Dynamic** stlač **Use this** a prehraj refrén.
  **Uvidíš:** video vyzerá ako návrh. Tvár nezakrýva text ani efekt, bod a miesto textu ostali, ako si ich nastavil.
  - Poznámka:
- [x] ⭐ **4.3** Jedným **Undo** sa vráť. Potom vyskúšaj **Cinematic** a **Minimal**, aj v druhom formáte.
  **Uvidíš:** jedno **Undo** vráti celý pôvodný strih. Každý návrh funguje na výšku aj na šírku.
  - Poznámka:ked som to isile vyskusat dal som undo, stlacil som smart create klikol na ciinematic prehral to a vsetko fungovalo no ked som chel prejst s myskou po timeline aby som preskocil prvych 30s tak to cele spadlo a dostal som chybovau hlasku "Cannot play this file. Try another MP3 or WAV." okpakujem ze ked som klikol len play tak tuto pasaz v pohode prehralo. ak zmenim projekt na  iny a potom sa vratim na tento tak nadalej mozem editovat ale znova ak prejdem s myskou po timeline tak to spadne. deje sa to aj pri inych smart create pesnicka numb a fotka f1, ked prejde cas okolo 26. sekundy, projekt je vyexportvany v "C:\Users\roman\Downloads\Linkin Park - Numb.vbproject"
- [x] **4.4** Zopakuj s **Image + Visualizer** a s vypnutým textom. Skús aj **Show 3 more** a **Back**.
    **Uvidíš:** vizualizér je mimo tváre, pokiaľ sa to dá. Pri veľkej tvári sa jej môže okrajom dotknúť, napíš, či to
  ruší. **Back** vráti predošlú trojicu.
  - Poznámka:
- [x] **4.5** Zatvor okno krížikom.
  **Uvidíš:** nič sa nezmenilo a skladba je tam, kde bola.
  - Poznámka:

## 5. Strihy a prechody fotky

- [x] **5.1** Nastav sa do skladby, stlač **+ Cut** a otvor **Style**. Pri **Photo transition** prejdi myšou nad dlaždicami.
  **Uvidíš:** dlaždice sú z tvojej fotky a každá sa pohne inak. Pri **Auto** je napísané, čo si vybralo.
  - Poznámka:
- [x] ⭐ **5.2** Vyskúšaj **Light sweep**, **Focus pull** a **Zoom pulse** a pri každom prehraj strih.
    **Uvidíš:** pás svetla, rozostrenie a návrat, priblíženie a návrat. Hneď po efekte fotka plynie ďalej, neskočí. Text,
  stmavenie
  ani tieň sa s fotkou nehýbu.
  - Poznámka:
- [x] **5.3** To isté s veľkým **Zoom** (300 %), s panorámou F2 a s **Fit whole**.
    **Uvidíš:** žiadny prázdny okraj. Pri **Fit whole** alebo tesnom zábere sa **Zoom pulse** môže namiesto priblíženia
  oddialiť.
  - Poznámka:
- [x] **5.4** S **Image + Visualizer** daj strihu **Transition** → **Camera roll** a **Photo transition** → **Zoom pulse**.
  **Uvidíš:** hýbe sa vizualizér a fotka dostane len svetlo. Pod dlaždicami je napísané prečo.
  - Poznámka:
- [x] **5.5** Nechaj všade **Auto** a prehraj celú skladbu.
  **Uvidíš:** v pokojných častiach sa na strihoch deje málo, pri nástupe refrénu najviac.
  - Poznámka:

## 6. Späť, znova a verzie

- [x] ⭐ **6.1** Nastav fotke bod, miesto textu, tému **Image** a pohyb. Stlač **Projects** → **Save version**, potom fotku
  vymeň a
  nastav inak. Stláčaj **Undo**, až kým nie je späť prvá fotka, a potom **Redo**.
  **Uvidíš:** s fotkou sa naraz vráti jej bod, výrez aj farby. Názov kroku je v bubline pri šípke.
  - Poznámka: neviem ci som to zreplikoval presne ako si chcel ale ak zmenim projekt nemam potom redo a ani undo cize neviem 
- [x] **6.2** V **History** obnov uloženú verziu cez **Restore as copy**.
  **Uvidíš:** prvá fotka so všetkým, čo k nej patrilo, aj s pohybom.
  - Poznámka:
- [x] **6.3** Vytvor druhý projekt s inou fotkou a prepínaj medzi nimi v **Projects**.
  **Uvidíš:** každý má svoju fotku a svoje farby, aj na obrázku karty.
  - Poznámka:

## 7. Export

Súbory si pusti v bežnom prehrávači, nie iba v prehliadači.

Kroky 7.1 až 7.5 rob v Edge alebo Chrome. Firefox nevie kódovať zvuk AAC, preto je v ňom **Export MP4**
neaktívne a panel napíše prečo. Vo Firefoxe sa dá skúsiť len 7.6. Projekt z Firefoxu prenesieš cez
**Export .vbproject** a **Import project** (krok 1.4).

- [x] **7.1** V **Export** nastav **Best part** → **15 s**, **30 fps** a stlač **Export MP4**.
  **Uvidíš:** video vyzerá ako náhľad v tom istom mieste: rovnaký záber fotky, rovnaké prechody, zvuk sedí s obrazom.
  - Poznámka: pri rovnakej pesnicke firefox a edge dava rozne best part firefox a edge sa pri 30s a 60s zhoduju: 39. sekunda pesnicky no firefox pre 30s dava taktiez 39.s no edge dava pri 15s best part 1:49
- [x] **7.2** **Length** → **Custom**, **From** tesne pred strihom a **To** pár sekúnd po ňom.
  **Uvidíš:** aj krátky výrez začína s fotkou tam, kde je v náhľade.
  - Poznámka:
- [x] ⭐ **7.3** Celá skladba A: **Full song**, **60 fps**, zapni **Export several files** a pri oboch formátoch zvoľ
  **Full song**.
  Tlačidlo sa zmení na **Export 2 MP4s**. Prehliadač sa môže spýtať, či povoliť viac stiahnutí.
  **Uvidíš:** dva súbory, `9x16` a `16x9`, oba celé, so zvukom až do konca. Náhľad je potom v pôvodnom formáte.
  - Poznámka (ako dlho trval):
- [x] ⭐ **7.4** Spusti to isté znova a pri druhom súbore stlač **Cancel**. Potom chvíľu prehrávaj a uprav niečo v projekte.
  **Uvidíš:** export sa hneď zastaví, projekt, formát aj miesto v skladbe sú ako predtým a aplikácia reaguje normálne.
  - Poznámka:
- [x] **7.5** Hneď po otvorení projektu, bez prehrania, urob **10s clip** a stlač **Export MP4**.
  **Uvidíš:** export možno chvíľu píše **Analysing the song…**, ale pohyb vo videu je rovnaký ako v náhľade.
  - Poznámka:
- [x] **7.6** **Other ways to record** → **Record in real time**. Nechaj bežať 15 sekúnd s kartou na očiach a stlač **Stop
  & save**.
  **Uvidíš:** súbor s rovnakým obrazom a so zvukom (MP4 alebo WebM podľa prehliadača).
  - Poznámka: ano funguje, vo firefox sa mi to stiahlo ako webm ale neviem potom vo win media plyer ake to je dlhe alebo posuvat cas

## 8. Video na pozadí

- [x] **8.1** Pri zapnutom **Animate Image** nahraj V cez **Upload video**.
  **Uvidíš:** video zakryje fotku, vizualizér je späť a panel napíše, že animácia čaká, lebo video je navrchu.
  - Poznámka: ak prechadzam cez timeline myskou alebo po nej klikam tak sa zobrazuje fotka respektive blika do popredia, pri beznom play ju vsak vidno nieje
- [x] **8.2** Stlač **Show the photo instead**.
  **Uvidíš:** video sa vypne a fotka sa hýbe ako predtým, bez vizualizéra. **Undo** vráti video.
  - Poznámka:

## 9. Safe mode a obmedzený pohyb

- [x] **9.1** Zapni **Adjust** → **Beat reactions** → **Safe mode** a prehraj strihy.
  **Uvidíš:** fotka stojí, prechody sú obyčajné strihy, nič nebliká. Panel to pri fotke povie. Po vypnutí je všetko späť.
  - Poznámka:
- [x] **9.2** V nastaveniach Windows nájdi „animácie“ (anglicky Accessibility, Visual effects, Animation effects), vypni
  ich a
  obnov stránku.
  **Uvidíš:** rovnaký pokoj aj bez Safe mode. Potom nastavenie vráť.
  - Poznámka:

## 10. Celkový dojem

- [x] **10.1** Pozri si celé exportované video A bez zastavovania, ako divák.
  **Uvidíš:** pohyb nevyrušuje, text sa dá čítať po celý čas, v refréne sa niečo deje.
  - Poznámka: par veci quick a studi si uzivatel nemusi vsimnut a moze si mysliet ze tam niesu funkcie ktore potrebuje , v adjust Accents is active. Manual style controls affect the base only. - neviem ako to odsrtranit aby som mohol menit visualizer alebo ani nechapem preco tam ta moznost potom je. respektive neviem ako vypnut styl aby som mal manualny rezim. pri niektorych visalizeroch pohyb slider settings laguje a posoby zasekane

## 11. Telefón

Toto sa bez skutočného telefónu overiť nedá. Export MP4 potrebuje HTTPS, takže adresa `http://192.168…` nestačí. Použi
nasadenú stránku s touto verziou a pridaj za adresu `?demo=0`, inak sa otvorí ukážka bez vlastných skladieb. Fotku aj
skladbu si daj do telefónu vopred.

### iPhone, Safari

- [ ] ⭐ **11.1** Vyber skladbu a potom v **Studio** → **Adjust** → **Background** fotku priamo z Fotiek.
  **Uvidíš:** fotka sa načíta a stojí správne hore, aj keď bola odfotená na výšku.
  - Poznámka:
- [ ] ⭐ **11.2** Zapni **Animate Image**, prstom ťahaj po fotke pod **Focus point**.
  **Uvidíš:** bod ide za prstom a panel sa pri tom neposúva.
  - Poznámka:
- [ ] **11.3** Otoč telefón nabok a späť, počas prehrávania.
  **Uvidíš:** obraz a panel sú vedľa seba, nič sa neprekrýva, bod a nastavenia ostali.
  - Poznámka:
- [ ] **11.4** Prehraj minútu s **Animate Image** a s **Image + Visualizer**.
  **Uvidíš:** pohyb je dosť plynulý. Telefón sa môže zohriať, ale stránka sa sama neobnoví.
  - Poznámka:
- [ ] **11.5** Zatvor Safari, otvor stránku znova a stlač **Resume**.
  **Uvidíš:** projekt je späť aj s fotkou a prehrávanie začne z miesta, kde bol.
  - Poznámka:
- [ ] ⭐ **11.6** **Export** → **10s clip** → **Export MP4**. Video si pusti v súboroch alebo vo Fotkách.
    **Uvidíš:** obraz ako v náhľade a zvuk. Ak je **Export MP4** neaktívne, panel povie prečo a ponúkne **Record in real
  time**.
  - Poznámka:
- [ ] **11.7** Skús aj celú skladbu a **Record in real time** na 10 sekúnd.
  **Uvidíš:** súbor sa uloží. Ak sa pri celej skladbe stránka obnoví, telefónu došla pamäť, zapíš si dĺžku a frame rate.
  - Poznámka:

### Android, Chrome

- [ ] **11.8** Zopakuj 11.1 až 11.3.
  - Poznámka:
- [ ] **11.9** Zopakuj 11.5 a 11.6.
  - Poznámka:

## 12. Templates

Skladby z `test/songs`, fotka F1 (portrét). Na začiatku **Custom background** s fotkou, bez bodu záujmu.

- [ ] ⭐ **12.1** Stlač **Style** → **Templates** a preklikaj tri karty.
  **Uvidíš:** jeden veľký náhľad na tvojej skladbe, malé obrázky na kartách. Názvy častí skočia na slohu aj refrén,
  **9:16** / **16:9** ukáže druhý formát a projekt ostane v tom svojom. **Another version** a **Back** fungujú.
  - Poznámka:
- [ ] **12.2** Zatvor okno krížikom aj **Escape**, raz pri hrajúcej a raz pri stojacej skladbe.
  **Uvidíš:** nič sa nezmenilo, skladba je tam, kde bola, a hrá či stojí ako predtým.
  - Poznámka:
- [ ] ⭐ **12.3** Stlač **Set focus point**, označ tvár, vráť sa do **Templates** a pri **Artist Portrait 2D** sleduj
  **Move the lyrics to a calmer place** zaškrtnuté aj nezaškrtnuté.
  **Uvidíš:** text sa v náhľade presunie a vráti. Tvár ostáva voľná.
  - Poznámka:
- [ ] ⭐ **12.4** Daj **Apply**, prehraj video, potom jedno **Undo** a **Redo**.
  **Uvidíš:** video vyzerá ako náhľad. Undo vráti všetko vrátane farieb, tmavosti, animácie fotky a miesta textu,
  Redo to zopakuje. Pred Apply bolo napísané, koľko strihov sa nahradí.
  - Poznámka:
- [ ] **12.5** Vypni **Custom background**, potom namiesto neho zapni video na pozadí. Vyskúšaj aj nový projekt bez fotky.
  **Uvidíš:** okno povie, čo chýba, a ponúkne to. Golden Hour a Dark Trap majú variant bez fotky, Artist Portrait
  fotku potrebuje. Video sa samo nevypne.
  - Poznámka:
- [ ] **12.6** Na telefóne na výšku aj na šírku otvor **Templates** a vyber šablónu dotykom.
  **Uvidíš:** nič netreba posúvať do strán, tlačidlá sa dajú pohodlne trafiť, **Apply** je dostupné.
  - Poznámka:

## Výsledky

Riadky vyplň podľa toho, čo si naozaj skúšal.

| Zariadenie | Systém | Prehliadač a verzia | Dátum | Prešlo | Neprešlo (čísla krokov) | Poznámka |
|---|---|---|---|---|---|---|
| | | | | | | |
| | | | | | | |
| | | | | | | |
| | | | | | | |

## Čo je overené automaticky

Stav k 27. 12. 2026, Windows 11, Chromium 156.0.8078.4, grafika Radeon 780M. Celá sada: **158 testov, všetky prešli**.

| Oblasť | Čo testy potvrdili |
|---|---|
| Staré dáta | Projekt z v1.0 aj s novinkami v1.1 prejde cez zálohu do čistého profilu: úprava, história, médiá, strihy, text a rovnaký obraz |
| Výmena fotky | **Undo**, **Redo** aj obnovená verzia vrátia fotku spolu s bodom, výrezom, farbami a pohybom |
| Smart Create | Dva režimy × text × dva formáty × tri návrhy, spolu 24 možností: bez prázdneho okraja, text v obraze a mimo chráneného kruhu, v **Animate Image** žiadny vizualizér |
| Export bez prehratia | Rovnaké prízvuky a prechody fotky ako v náhľade |
| Prechody | Tesný záber, panoráma a **Fit whole**: žiadny skok, prázdny okraj ani pohyb tieňa |
| Telefón | Len napodobený v Chromiu: výber fotky, bod prstom, otočenie, uloženie, export a záznam bez podpory MP4 |

Mimo automatických testov, jednorazovo: vo WebKite 27.2 z Playwrightu sa dala nahrať
fotka, zapnúť animácia, nastaviť bod dotykom a otočiť obrazovka. Zvuk ani export sa v ňom vyskúšať nedá. Skutočný iPhone, Android ani Mac skúšané neboli.

Päťminútová skladba pri 60 fps, tá istá scéna (fotka, Bars, text, 20 strihov), každé meranie raz:

| Export | Bez animácie fotky | S animáciou |
|---|---|---|
| 9:16: čas, najviac pamäte | 5:47, 1,5 GB | 5:40, 1,5 GB |
| 9:16 a 16:9: čas, najviac pamäte | 8:57, 2,0 GB | 10:29, 2,1 GB |
| Zrušený v polovici: pamäť po minúte | 1,0 GB | 1,1 GB |

V pamäti po zrušení je aj prvý hotový súbor (asi 440 MB), ktorý aplikácia ponúka na opätovné uloženie.
