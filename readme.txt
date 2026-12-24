Aii3 website

This directory is the GitHub Pages checkout. The editable React source lives
in the separate aii3-2.0/aii3-main checkout. Each repository has its own
Git status. The site runs at the domain root and uses hash links so refreshing
a product or article works on static hosting.

Password-protected editor

    cd aii3-2.0/aii3-main
    PUBLIC_URL=. npm run build
    npm run admin -- --open

The first run opens a private link in Brave to set the password. After setup,
open http://127.0.0.1:4195/admin to edit pages, build logs and products.
The matching site runs at http://127.0.0.1:4195/. Saved edits apply there
immediately. GitHub Pages serves a static copy. See aii3-2.0/aii3-main/README.md
for hosting, password reset and publishing instructions.

Static preview

From this directory, run the following command and open http://127.0.0.1:4193/

    python3 -m http.server 4193 --bind 127.0.0.1

The homepage and the Aii3 logo open About Us. Archie's introduction types
out on each visit. Use Skip typing to see it all at once or Replay typing
to watch it again. Reduced motion shows the full introduction immediately.
The separate loading screen appears only on slower requests.
Use /#products for the catalogue, /#blog for the full blog, and /#projects for
every project. Choosing a project opens its page directly. The 3D model link on
a post opens the model viewer at /#models/<project>. Press / to search. In the
model viewer use the up and down arrows to change model and Enter to read its post.

Development

    cd aii3-2.0/aii3-main
    npm ci
    npm start

Run the remaining commands below from aii3-2.0/aii3-main.

About Us

Edit the team introduction through Pages in /admin or in public/home.json.
Contact links and the selected rover are in src/About.js.
The square portrait is src/archie.jpg. The browser turns it into text using
src/Portrait.js. Choose Photo to see the original or archie.txt to download
the ASCII portrait.

Products

Edit public/products.json. Each group contains a category and an items array.
Copy an item, give it a unique ID and slug, then edit its name, summary,
overview, specs and CAD filename. Keep published slugs stable because they
identify both the URL and the item in a saved bag.

The product and its blog post share the same CAD filename in public/models.json.
The site links them automatically. The bag stores quantities in the browser
and generates an email for archie@aii3.org. Customers review the draft before
sending. The address is set in src/library.js. No orders or payments are
processed on the site.

Featured projects

The featured list in src/library.js sets which projects appear and their order.
Add the type, short description and optional photo for each in src/Featured.js.
Put resized photos in src/featured. A project without a photo shows its CAD model.

Models

Keep OBJ exports in public/stls and binary STL source files in cad. Use unique
base names for models. The rover comes from the supplied low-resolution STL.
After adding or changing CAD files or assigning a new model, regenerate the
web previews with the following command.

    npm run prepare-models

The script writes public/wires. It keeps all 20,968 triangles of the supplied
rover and reduces dense meshes for the web. Change initial camera angles in
src/models/render.js. Keep original source meshes in the source checkout.

Blog

Keep numbered HTML exports in public/blog, media in public/blog/assets, and
the PDF list in public/blog/pdfs/manifest.json. Add each new post to
public/models.json or run python3 public/model_update.py from the React
directory and review the new entries. The number prefix groups entries into
build logs, pages (0) and interactive tools (99). src/library.js controls
which projects appear in the individual sidebar groups.

The reader loads Mobirise article sections on demand and runs standalone
simulations in their own frames. It detects white or checkerboard backdrops
when images load. The source images stay intact. Click a picture to enlarge
it and choose Show original to inspect the unmasked version. Circuit diagrams
listed in src/backgroundMask.js use light gray paper to keep labels legible.

Videos use the original YouTube IDs from each post's iframe src or data-src.
The reader creates a lazy-loaded YouTube player and a direct watch link.
No video downloads or local video assets are needed. For vertical footage,
add the YouTube ID to portraitVideos in src/Article.js.

Build and update the local Pages checkout

    CI=true npm test -- --watchAll=false --runInBand
    npm run test:admin
    PUBLIC_URL=. CI=true npm run build
    node scripts/copy-pages.mjs ../.. --with-content

The last command updates the Pages app, homepage text, catalogue, index,
wireframes, rover game, new uploads and article files. Check the Pages checkout
for independent edits first. The --with-content flag can overwrite articles.
Leave it out to keep existing blog HTML untouched. No command above publishes
or pushes either checkout.
