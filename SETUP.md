# Setting up the editor (free)

The site is plain HTML, so it can be hosted for free. Your artworks, titles, years,
descriptions and order are saved in **Supabase**: a free database with image storage and a
secure login. Setup takes about 15 minutes, once.

## 1. Create the Supabase project
1. Sign up at <https://supabase.com> (free plan, no card needed) and click **New project**.
2. Pick any name, set a database password (you won't need it day to day), and choose the
   region closest to you (e.g. *Southeast Asia (Singapore)*).

## 2. Create the table, storage and security rules
1. In your project, open **SQL Editor**, then **New query**.
2. Paste everything from [`supabase-setup.sql`](supabase-setup.sql) and click **Run**.
   You should see "Success. No rows returned".

## 3. Create your login (and lock everyone else out)
1. **Authentication → Sign In / Providers**: turn **off** "Allow new users to sign up".
2. **Authentication → Users → Add user → Create new user**
   - Email: `artofrette@gmail.com`
   - Password: a strong password. This is the one the "Confirm your password" screen asks
     for. **Don't reuse your secret phrase**, since that only opens the door.
   - Tick **Auto Confirm User**.

## 4. Connect the site
1. **Project Settings → API** (or **Data API / API Keys**): copy the **Project URL** and the
   **anon / public** key.
2. Paste them into [`config.js`](config.js):
   ```js
   SUPABASE_URL: "https://xxxx.supabase.co",
   SUPABASE_ANON_KEY: "eyJhbGciOi...",
   ```
   The anon key is meant to be public. The security rules from step 2 make sure only your
   account can change anything.

## 5. Put the site online (free)
Pick one:
- **Netlify Drop**: go to <https://app.netlify.com/drop> and drag the whole `portfolio-art`
  folder in. To update later, drag it in again from your site's *Deploys* page.
- **GitHub Pages**: push this folder to a GitHub repository, then go to
  **Settings → Pages → Deploy from branch → main**.

## 6. First visit to the editor
1. Open your live site and type your secret phrase anywhere on the page. On a phone, type it
   into any text box, like the commission form.
2. "Is that you, rettesu?" → **Yes** → enter the password from step 3.
3. Click **Import starter artworks**. This copies the artworks already in the folder into
   your gallery so you can rename, describe, reorder or delete them.

4. Open the **Services** tab and click **Import starter services**. This creates your 4
   services and links their example photos.

From then on, the editor has three tabs:
- **Artworks**: post, edit, delete and reorder. Tag something as *Commission* to add the
  client (a name, Anonymous, or Rather not say). Use "Service example for" to show it on a
  service's page, and "Show on the Artwork page" to hide service-only pictures from the gallery.
- **Services**: add, edit, delete and reorder services. Each one has its own photos (upload
  new ones, or pick from your gallery) and a Skeb/surprise switch for "no sketch approval,
  updates or revisions".
- **Site text**: your profile picture, intro and stats, Rules, Payment, and
  Contact & social media.

When you're signed in, the public site shows an **✎ Edit this page** button.

More on artworks:
- **Post new artwork**: drop images onto the editor page, or click the "Post new artwork" box.
- **Edit**: click a card to change the title, year, category or description, replace the
  image, or delete it.
- **Reorder**: drag the cards. The order is saved right away, and the first 3 are
  featured on Home.
- Changes show on the public site as soon as visitors refresh.

## Good to know
- **Free-plan limits:** 1 GB of images and 500 MB of data, which is plenty. Uploads are
  automatically resized to 2560 px and saved as WebP to save space.
- **Pausing:** Supabase pauses free projects after **7 days with no activity**. If the
  gallery stops loading, open the Supabase dashboard and click **Restore project**. Nothing
  is lost, and while it's paused the site falls back to the starter artworks.
- **Changing your login email:** update `ADMIN_EMAIL` in `config.js` **and** the email in
  `supabase-setup.sql`, then run the SQL again.
- **Commission form:** the first inquiry sends an activation email from FormSubmit to
  artofrette@gmail.com. Click the link once to start receiving inquiries.
