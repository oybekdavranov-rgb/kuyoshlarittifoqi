# Greene's CMS (real backend + admin panel)

Bu loyiha siz yuborgan statik Greene's sayti uchun tayyorlangan real CMS variantidir.

## Nimalar ishlaydi

- `Staff Login` orqali admin panelga kirish
- Saytdagi **matnlar**, **linklar**, **rasmlar** va **video**larni admin paneldan tahrirlash
- Har qanday text/image/video ustiga bosilganda ochiladigan alohida link biriktirish
- Elementni vaqtincha yashirish
- Upload qilingan fayllarni kutubxonada saqlash
- Rasm/video/fayl yuklash va o‘chirish
- Admin email va parolini ichkaridan almashtirish
- O‘zgartirilgan elementni `Original holatga qaytarish`

## Texnologiya

- Node.js 22+
- Built-in HTTP server
- SQLite (`node:sqlite`)
- Statik frontend + runtime override CMS

## Ishga tushirish

```bash
npm start
```

Keyin:

- Sayt: `http://localhost:3000`
- Admin login: `http://localhost:3000/admin/login`
- Admin panel: `http://localhost:3000/admin`

## Default login

- Email: `admin@greenes.local`
- Parol: `Admin123!`

Birinchi kirgandan keyin admin paneldagi **Sozlamalar** bo‘limidan email/parolni almashtiring.

## Muhim izoh

- Bu versiya siz yuborgan **bir sahifalik `index.html`** saytga CMS ulab beradi.
- Kontent o‘zgarishlari `data/app.db` ichida saqlanadi.
- Original frontend fayllar o‘chirib yozilmaydi; o‘zgarishlar backend orqali saytga qo‘llanadi.
