# JABATAN DASAR HYPER CASUAL GAMES

**18 Pemain · 6 Cabaran · 1 Juara**

Kejohanan WebGL 3D Jabatan Dasar PTPTN yang dinaik taraf daripada fail HTML asal. Arena, reka bentuk dashboard, warna PTPTN, avatar chibi, kamera, muzik, kesan bunyi, papan kekunci dan joystick maya menggunakan kod permainan asal.

1. Obstacle Rush
2. Colour Panic
3. Coin Frenzy
4. Dodge Madness
5. Sky Jump
6. Mini Trail Challenge

## Analisis fail asal

Fail HTML asal membina QR daripada origin halaman semasa dan menyerahkan daftar peserta kepada tab hos. Ia menghantar mesej melalui broker MQTT awam, PeerJS dan BroadcastChannel. Daripada kod tersebut, pembukaan pautan QR sahaja belum menjamin bahawa peranti peserta mencapai ruang permainan yang boleh dicapai hos. Versi ini menggunakan satu pelayan untuk mengesahkan penyertaan, mengagihkan sesi dan menyiarkan daftar peserta. Pada Render, QR menggunakan origin awam yang dibekalkan perkhidmatan.

## Jalankan secara tempatan

Pasang Node.js 24 dan jalankan arahan berikut dari direktori yang mengandungi `package.json`.

```bash
npm ci
npm start
```

Buka `http://localhost:3000`. Hos membuka **Cipta Bilik** dan peserta memasukkan kod atau mengikut pautan jemputan. Untuk ujian pada komputer yang sama, buka sesi peserta dalam profil penyemak imbas berasingan atau tetingkap peribadi. Mod latihan boleh digunakan oleh seorang pemain.

## GitHub dan Render

1. Ekstrak ZIP dan letakkan semua kandungan projek, termasuk `.gitignore` dan `render.yaml`, di akar repositori GitHub. Pastikan fail `package.json`, `package-lock.json`, `server.js` dan folder `public/` berada pada aras yang sama dengan `render.yaml`.
2. Dalam Render, pilih **New → Blueprint**, pilih repositori dan cabang GitHub, kemudian gunakan konfigurasi yang dikesan. Blueprint mencipta satu **Node Web Service**. Untuk mencipta Web Service secara manual, gunakan **Build Command** `npm ci --omit=dev`, **Start Command** `npm start`, dan **Health Check Path** `/healthz`.
3. Selepas perkhidmatan mencapai status **Live**, buka URL HTTPS yang dipaparkan pada dashboard Render. Hos mencipta bilik dari URL itu dan mengedarkan QR yang baharu. Render membekalkan `RENDER_EXTERNAL_URL` secara automatik, dan QR membuka `/?room=KOD` pada URL tersebut. Jika menggunakan domain tersuai, tetapkan `PUBLIC_BASE_URL` kepada origin HTTPS domain itu tanpa laluan. Nilai ini hanya diperlukan untuk menggantikan URL lalai.
4. Untuk raptai, buka pautan jemputan pada komputer melalui Wi-Fi dan pada telefon melalui data mudah alih. Sahkan nama kedua-dua peserta di lobi hos. Mulakan kejohanan, periksa kira detik dan kedudukan, kemudian putuskan dan pulihkan sambungan telefon.

Render menetapkan `PORT`. Pelayan mendengar pada `0.0.0.0` dan menyampaikan HTML, CSS, aset, QR dan Socket.IO pada origin yang sama. Simpan satu instans perkhidmatan kerana bilik disimpan dalam memori proses. Blueprint menggunakan pelan **Free**. Instans tersebut boleh memerlukan masa untuk dihidupkan semula selepas melahu. Deploy atau restart proses memadamkan bilik aktif dan sesi untuk bilik itu.

## Hos dan peserta

- **Hos.** Cipta bilik, paparkan QR, pilih turutan serta tempoh enam cabaran dan lihat status sedia serta latensi di lobi. Hos mengawal mula, jeda, sambung, lompat, mula semula, tamat dan set semula kejohanan melalui dashboard. Kamera hos mengikuti kedudukan peserta. Hos mempunyai sesi khusus di luar 18 slot peserta.
- **Peserta.** Imbas QR, taip nama dan pilih avatar. Gunakan WASD atau kekunci anak panah untuk bergerak, Space untuk melompat dan Shift untuk pecut. Pada telefon, gunakan joystick, butang Lompat dan Pecut. Power-up aktif selepas dikutip. Tunggu sambungan pulih pada tab yang sama jika rangkaian bertukar.
- **Pemulihan sesi.** Pelayar menyimpan bukti sesi di `sessionStorage`. Selepas sambungan atau halaman dipulihkan, pelayan menghantar fasa, masa, identiti, markah dan kemajuan terakhir yang diterimanya. Slot peserta di lobi disimpan selama tiga minit selepas terputus. Semasa kejohanan, slot peserta disimpan sepanjang hayat bilik. Bilik ditutup selepas hos terputus selama sepuluh minit atau keluar melalui butang Keluar Bilik.
- **Keputusan.** Skor akhir pusingan menggunakan formula asal `max(150, 1050 − 50 × kedudukan)`. Mod Pasukan mengekalkan pengagihan serta penanda pasukan asal. Keputusan dan podium terus memaparkan kedudukan individu.

## Rangkaian dan prestasi

- Pelayan mengesahkan peranan hos, menjalankan jam pusingan serta menentukan mata, kemajuan perlumbaan dan keputusan. Fizik avatar kekal setempat untuk input segera. Pelayan memeriksa pergerakan dan jarak kutipan berdasarkan arena, serta menghantar pembetulan kedudukan apabila sampel melampaui had. Pengesahan ini sesuai untuk kejohanan dalaman dengan pelayan tunggal.
- Animasi menggunakan `requestAnimationFrame`. Klien menghantar sampel pergerakan kira-kira 9–17 kali sesaat ketika bergerak, dengan lebih sedikit sampel ketika diam. Pelayan mengehadkan siaran bilik penuh dan mengurangkan kadar ketika tiada pergerakan. Klien menginterpolasi sampel avatar lain. Papan kedudukan disegarkan mengikut kadar tetap dan perubahan data.
- Grafik **AUTO** bermula pada tahap asal dan melaraskan resolusi serta bayang berdasarkan masa bingkai. Pilihan HIGH, MEDIUM dan LOW kekal tersedia. Sasaran ialah 60 FPS pada peranti yang berkemampuan dan bergantung pada GPU, resolusi serta beban peranti.

## Ujian

```bash
npm ci
npm test
npx playwright install chromium
npm run test:browser
```

Skrip penyemak imbas menggunakan Chromium sistem jika tersedia, atau Chromium Playwright. Ujian WebGL menggunakan perenderan perisian dengan kadar lukisan terkawal supaya tiga sesi boleh diuji bersama. Tetapkan `CHROMIUM_PATH` untuk menentukan binari tertentu. Ujian beban membuka sesi Socket.IO sementara dalam proses ujian. Projek permainan memaparkan peserta yang benar-benar menyertai bilik.

| Ujian | Liputan |
| --- | --- |
| Integrasi Socket.IO | Cipta bilik, nyahkod imej QR dan semak origin HTTPS serta Room ID, dua peserta melalui WebSocket atau HTTP polling, latensi, arahan hos, sambung semula, keputusan walaupun hos terputus, checkpoint dan penamat bagi tiga perlumbaan |
| Beban tempatan | 18 peserta dan 1 hos bersambung serentak, peserta ke-19 ditolak, kemas kini kedudukan dan mata diterima semua klien |
| Chromium | Hos, satu sesi desktop dan satu sesi telefon emulasi, penyertaan melalui URL QR, papan kekunci, joystick sentuh, enam arena, keputusan, podium dan muat semula ketika bermain |
| Raptai peranti fizikal | Perlu dijalankan selepas deploy Render untuk mengesahkan Wi-Fi bersama data mudah alih serta kadar bingkai pada telefon sasaran |

## Fail projek

```text
server.js                 Express, Socket.IO, sesi, QR dan keputusan
public/index.html         Susun atur permainan asal
public/css/               Gaya PTPTN dan utiliti Tailwind yang telah dibina
public/js/game-rules.js   Takrif enam arena dan peraturan dikongsi
public/js/network.js      Pengangkutan, masa, latensi dan pemulihan
public/js/game.js         Enjin Three.js, input, audio dan dashboard
test/                     Ujian integrasi, beban dan Chromium
render.yaml               Render Blueprint
```

Three.js, Tone.js, fon dan pustaka rangkaian disampaikan oleh Express daripada pakej terkunci. Geometri, tekstur papan tanda dan audio asal dijana melalui kod. Jika kelas Tailwind berubah, bina semula CSS menggunakan `npx tailwindcss -i tailwind.css -o public/css/utilities.css --minify`.
