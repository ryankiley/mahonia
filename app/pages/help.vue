<script setup lang="ts">
// CONTACT_EMAIL is auto-imported from app/utils/site.
//
// How Mahonia works, for the parts the app itself can't show: what the two links
// are, where a weight comes from, what an import keeps, how the Trip tab gets its
// numbers, and how an assistant connects. It describes the MODEL, not the interface.
// A sentence about which menu holds what goes stale the week the menu moves; a
// sentence about what an edit link is stays true for years. Name a control only
// where there is no other way to find it, and by the label the app actually shows.
//
// Every claim here was read off the code that does it, not off the README or About,
// which had both drifted: the README said either link could be replaced and a delete
// undone well after the toast, and About promised a morning-by-morning pack weight the
// Trip tab doesn't show. Change the behavior, change the sentence.
//
// Short and plain, on purpose. No colon or dash setting up an elaboration, no tagline
// sentences, no "never X" pivots: they read as machine-written (Ryan's call, and
// tests/prose-dashes.test.ts holds the dash half of it).
import { LIST_REAP_STALE_DAYS } from "~~/shared/retention";

usePageSeo({
  title: "Help — Mahonia",
  description: "How Mahonia’s links, weights, imports, trip planning, and assistant connector work.",
});
</script>

<template>
  <div>
    <SiteTopbar label="Help" />
    <main id="main-content" tabindex="-1" class="wrap page">
      <div class="prose">
        <h1 class="visually-hidden">Help</h1>

        <!-- ================= Links ================= -->
        <h2 id="links" class="help__section">Your list and its links</h2>
        <p>
          A list needs no account. It’s saved, and gets two links, both in the Sharing panel, once it
          has an item with a name or a weight, or a trip: a route or the trail’s distance, both of the
          trip’s dates, or a day filled in on the Trip tab. A trail link on its own isn’t a trip.
          Copying either link saves the list straight away, whatever it holds.
        </p>
        <ul>
          <li>
            <strong>The edit link</strong> lets anyone who holds it change the list. Keep it private
            and save it somewhere safe.
          </li>
          <li>
            <strong>The read-only link</strong> lets anyone who has it see the list, always at its latest version. It
            isn’t listed or indexed anywhere.
          </li>
        </ul>
        <p>Two people with the edit link can edit at once and see each other’s changes within seconds.</p>

        <h3>Reading and editing</h3>
        <p>
          A list you’ve already built opens to be read, so a tap can’t change it and a trip’s places
          open in Google Maps. The pencil in the corner unlocks it, and the checkmark goes back. A new list
          opens unlocked.
        </p>

        <h3>If a link gets out</h3>
        <p>
          “Replace edit link” in the Share tab makes a new edit link, and the old one stops working.
          The read-only link can’t be replaced, so if it reaches the wrong person, use “Duplicate this
          list”, which gives the copy new links, and delete the original.
        </p>

        <h3>If you lose the edit link</h3>
        <p>
          “Your packs” in the editor lists every list this browser has opened. If you clear the
          browser’s data, a list with no account behind it opens only from its edit link, and I can’t
          recover that.
        </p>
        <p>
          Signed in, the lists this browser made and every list you make are filed under your
          account, and open on any device you sign in on. To file a list someone sent you, use “Add
          to your account” in the Share tab.
        </p>

        <h3>Undo, history, and deleting</h3>
        <p>
          Removing an item or folder can be undone for a few seconds. “Recent changes” in the Share tab
          lists each change with its time and who made it, and Restore beside one puts the list back
          to how it was before that change, for everyone with the link. Only the last few are kept,
          so if something older is lost, email me.
        </p>
        <p>
          “Delete this list” removes it for everyone and can’t be undone in the app. The only lists
          cleared automatically are ones left untouched for {{ LIST_REAP_STALE_DAYS }} days with one item or
          none and no trip. The <NuxtLink to="/legal#privacy">privacy policy</NuxtLink> has the details.
        </p>

        <h3>Packing</h3>
        <p>
          Packing turns the list into a checklist. Checks are saved for everyone with the edit link, and the read-only link doesn’t show them. “Clear checks” resets them.
        </p>

        <!-- ================= Weights ================= -->
        <h2 id="weights" class="help__section">Weights and the catalog</h2>
        <p>
          As you type an item’s name, the catalog suggests matching gear, and picking one fills in
          its brand, type, and weight. Nearly every catalog weight is the maker’s published figure, from
          its own page or a shop’s. A few were weighed by hand, and a few marked “community” were typed by other people and
          haven’t been checked yet.
        </p>
        <p>How some gear is weighed:</p>
        <ul>
          <li>
            Tents at their packaged weight, with stakes and bags, which is heavier than the trail or
            minimum figure. A tent found only at trail weight says “trail weight”.
          </li>
          <li>
            Food with its pouch. An item found only at net weight says “net”, and a canister’s “net
            fuel” is the gas alone.
          </li>
          <li>
            Trekking poles, shoes, socks, and gloves as a pair. A multi-pack says so (“3-pack”), and
            everything else is one item.
          </li>
        </ul>

        <h3>When a weight is wrong</h3>
        <p>
          Type your own weight over it. Your list uses your number, and the item stays linked to the catalog. If the catalog is wrong, use “suggest a fix” on the item, ideally with a link to the
          maker’s or a shop’s page. A fix with a link from a known maker or shop updates the catalog
          for everyone at once, and any other fix to a checked weight waits for a source.
        </p>

        <h3>Units and totals</h3>
        <ul>
          <li>
            Type a weight with its unit, like <code>820 g</code> or <code>3.8 oz</code>. The item keeps that unit while totals stay in the list’s unit, which you change by tapping the big
            total.
          </li>
          <li>
            <strong>Base</strong> is the pack without what gets used up. <strong>Worn</strong> is
            what’s on your body. <strong>Consumable</strong> is food, water, and fuel.
            <strong>Carried</strong> is base plus consumable.
          </li>
          <li>An item can be partly worn, like one pair of socks out of three.</li>
          <li>Food items take calories, totalled for the list and per day once the trip has dates.</li>
          <li>“Keyboard shortcuts” in the editor’s ⋯ menu lists the rest.</li>
        </ul>

        <!-- ================= LighterPack ================= -->
        <h2 id="lighterpack" class="help__section">Moving from LighterPack</h2>
        <p>
          “Import a list…” in the editor’s ⋯ menu takes a LighterPack share link, a CSV, or a Mahonia
          backup, and makes a new list from it.
        </p>
        <ul>
          <li>
            Each LighterPack category becomes a folder, and each item keeps its name, description,
            quantity, weight and unit, worn and consumable marks, and link.
          </li>
          <li>Prices, the list’s name, and its unit don’t come across.</li>
          <li>Items that exactly match a catalog product arrive linked to it.</li>
          <li>A list holds up to 1,000 items in 50 folders.</li>
        </ul>

        <h3>Getting a list back out</h3>
        <p>
          The Export tab in Sharing copies the list as plain text or Markdown, or downloads it as a
          CSV or a JSON backup. The backup has everything except your body weight, and importing it
          restores the whole list. A read-only link offers the same exports in its ⋯ menu, without checks, and adding <code>.md</code> to its address gives you Markdown.
        </p>

        <!-- ================= Trips ================= -->
        <h2 id="trips" class="help__section">Planning a trip</h2>
        <p>The Trip tab works from the list’s dates and trail.</p>
        <ul>
          <li>
            Add the trail in the list’s header. With a link, you type the distance yourself. A map file (GPX, KML, KMZ, TCX, FIT, GeoJSON, or GeoRSS, up to
            10 MB) gives the distance and climb. The file stays in your browser, and Mahonia keeps
            only the line the trail follows.
          </li>
          <li>
            An imported route is moved onto the trails the map draws, so the line sits on the path
            however far you zoom in. “Use the file’s line” in the trail’s form puts it back as the
            file had it. Where the map has no trail nearby, that stretch stays as the file had it.
          </li>
          <li>
            With no file, press “Draw route” on the Trip tab’s map.
            Draw a rough line and it settles onto the trails. For an out and back, draw to the
            turnaround and press “Double back?” there. For a loop, finish near where you started.
          </li>
          <li>
            On a trip of several days, the first line you draw is every day’s, so a long trail is
            drawn once. For hikes in separate places, press “Draw” beside a day and draw that day’s.
          </li>
          <li>
            To change a route, press the pencil on the map. Drag the line onto another trail, draw
            a stretch by hand, or erase part of it and join the gap up again. The straight-line
            switch draws off the trails, for ground the map has no path on. Every change is
            saved as you make it, with your pins and days where they were, and Undo steps back.
            Shrink the map when you’re finished.
          </li>
          <li>
            The days follow the trip’s dates. Type how far each day goes, or drag the camps along the
            map.
          </li>
          <li>
            Name where each day’s hike ends. That’s where you sleep, unless you pick “Sleep
            somewhere else” on its row; pick camp, hut, or hotel from its icon. The next day starts
            where it ends. Type 0 as the distance for a day you arrive or rest, and it says “No
            walking”.
          </li>
          <li>
            Each day shows its distance, climb and descent, walking time, sunrise and sunset,
            calories, and its usual weather. Within a week of the day (nine days outside the US),
            that becomes the forecast, which links to the full one, and in the US any severe
            weather warning in force there shows beside it. Once the day is over, it shows the
            weather the day had. Marking water on the route adds the day’s longest dry carry.
          </li>
          <li>
            Under each day, “Add a stop” is for anywhere you’re going: a viewpoint, a hut for lunch, a
            shop in town. One near the day’s route joins the hike, with how far along it is. “Add a
            ride” is for a bus, shuttle, ferry, or cable car, and “Add where you sleep” for a night
            that isn’t at the end of the hike. Anything else goes in the day’s note.
          </li>
          <li>
            On the trail, the arrow on the map shows where you are: the day you’re on, how far
            you’ve come, and how far and how high it is to the day’s end. Off the route, it says how
            far away it is. Your location stays on this device.
          </li>
          <li>
            “Add people” in the ⋯ menu names who’s coming, up to 12. Each person’s load is the items
            marked as theirs, worn things included.
          </li>
        </ul>

        <h3>Where the numbers come from</h3>
        <ul>
          <li>
            Walking time uses Tobler’s hiking function, slowed about 1% per kilogram carried. The
            pack gets lighter each day as the food is eaten (water isn’t counted, since you refill
            it). Each hour of walking adds 10 minutes for breaks.
          </li>
          <li>
            Sunrise and sunset are for the middle of the day’s route, on the local clock, without
            allowing for hills. They change color when the walk leaves less than two hours of light
            spare.
          </li>
          <li>
            Calories use your body weight if you give it, under Your weight in the ⋯ menu, and are
            good to about 20%. A day with no hike counts as a day at rest. Your weight stays on this
            device. Food packed, beside them, is the calories logged on the list’s food: shared evenly
            on Everyone where the list names several people, and a picked person’s own food on theirs.
          </li>
          <li>
            Climb comes from the heights in the map file. A file with none, a route you drew, and
            any stretch you redraw take theirs from the terrain under the line.
          </li>
          <li>Distance is in miles unless you pick kilometers. Climb is in feet or meters to match.</li>
        </ul>

        <h3>What a read-only link shows</h3>
        <p>
          A read-only link shows the trip as the Trip tab does: the elevation profile, the map with
          its route line and waypoints, and each day’s distance, climb, note, where you sleep, and
          what the day is like, with its walking time. It leaves out calories and your weight,
          which are about you rather than the route. A recorded track can start where you live, so look at where the
          line begins before you share the link.
        </p>

        <h3>A video of the route</h3>
        <!-- The one link into /trail-spin from the rest of the site. It is in the sitemap, but
             a page nothing links to is one search finds late and ranks low, and this is
             where a reader already has a route file in hand. The link text is the page's
             own title, which is what it is searched by. -->
        <p>
          <NuxtLink to="/trail-spin">Make a video of your route in 3D</NuxtLink> turns a map file
          into a spinning line and saves it as a short video. It needs no list, and the file stays in
          your browser.
        </p>

        <!-- ================= My Gear ================= -->
        <h2 id="gear" class="help__section">My Gear and your account</h2>
        <p>
          <NuxtLink to="/gear">My Gear</NuxtLink> keeps the gear you own and offers it on every list
          you make. It needs an account. Sign in with a passkey or an emailed link, which works once
          within 15 minutes, and a new address gets an account the first time it asks for a link.
        </p>
        <ul>
          <li>
            A list doesn’t add anything to My Gear by itself. Save a piece with the button on its
            row, or a whole list’s gear with “Add to My Gear…” in the list’s ⋯ menu, which lets
            you uncheck what isn’t yours.
          </li>
          <li>
            A kit is a set you pack together, like a stove, pot, and lighter, and goes onto a list as
            one group. Make one under Kits in My Gear, or save a list’s group with “Save to My Gear as
            a kit”.
          </li>
          <li>
            “Remove” takes a piece out of My Gear and keeps it out, even if a list still has it. To
            bring it back, add it again in My Gear.
          </li>
          <li>
            The share button at the top of My Gear copies a read-only link to your gear and kits, with
            your name only if you’ve set one on your account. It never shows prices, and shows food only
            where it’s packed in a kit. “Stop sharing” there turns the link off at once, and copying it
            again makes a new one.
          </li>
          <li>“Download everything” in your account downloads your filed lists and My Gear.</li>
          <li>
            “Delete account” erases your email, passkeys, and My Gear. Your lists stay, with their
            links, unless you check “Delete my lists too”.
          </li>
        </ul>

        <!-- ================= Assistants ================= -->
        <h2 id="assistants" class="help__section">From an assistant</h2>
        <p>
          You can connect Mahonia to an AI assistant, such as Claude or ChatGPT, and ask it to work
          on your lists. The address to add is <code>https://mahonia.app/mcp</code>. Without signing
          in, it can read a list from its read-only link, search the catalog, make a list, and change one given its edit
          link, with the same permissions those links give a person.
        </p>
        <p>
          Signed in, it can also reach the lists filed under your account, and My Gear. It asks you
          to sign in the first time, and stays connected until you disconnect it under “Assistant
          access” in your account.
        </p>

        <h3>Setting it up</h3>
        <ul>
          <li>
            <strong>Claude</strong>, on the web, desktop, or phone:
            <a
              href="https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Mahonia&connectorUrl=https%3A%2F%2Fmahonia.app%2Fmcp"
              target="_blank"
              rel="noopener noreferrer"
              >add Mahonia as a connector</a
            >
            and choose “Sign in when needed”. It works in Claude Code too.
          </li>
          <!-- each name once, as its own install link: it read "Cursor and VS Code: one
               click, for Cursor or VS Code." -->
          <li>
            <a
              href="https://cursor.com/install-mcp?name=mahonia&config=eyJ1cmwiOiJodHRwczovL21haG9uaWEuYXBwL21jcCJ9"
              target="_blank"
              rel="noopener noreferrer"
              ><strong>Cursor</strong></a
            >
            and
            <a
              href="https://insiders.vscode.dev/redirect/mcp/install?name=mahonia&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fmahonia.app%2Fmcp%22%7D"
              target="_blank"
              rel="noopener noreferrer"
              ><strong>VS Code</strong></a
            >
            each add Mahonia in one click.
          </li>
          <li>
            <strong>ChatGPT</strong>: in Settings, turn on Developer mode and add the address with
            “No Authentication”.
          </li>
          <li>
            <strong>Claude Code</strong>:
            <code class="help__cmd" tabindex="0"
              >claude mcp add --transport http --scope user mahonia https://mahonia.app/mcp</code
            >
          </li>
          <li>
            <strong>Gemini CLI</strong>:
            <code class="help__cmd" tabindex="0"
              >gemini mcp add --transport http mahonia https://mahonia.app/mcp</code
            >
          </li>
          <li>
            <strong>Anything else</strong> takes the address. A client that only speaks stdio can
            bridge to it:
            <code class="help__cmd" tabindex="0">npx mcp-remote https://mahonia.app/mcp</code>
          </li>
        </ul>
        <p>
          A client that can’t sign in can use a token instead. Make one in your account from Connect,
          under “Assistant access”, and send it as an <code>Authorization: Bearer</code> header. It’s shown
          once and lasts until you revoke it.
        </p>

        <h2 class="help__section">Questions?</h2>
        <p>
          Email <a :href="`mailto:${CONTACT_EMAIL}`">{{ CONTACT_EMAIL }}</a>, or use “Send
          feedback…” in the editor’s ⋯ menu.
        </p>
      </div>
    </main>
  </div>
</template>

<style scoped>
/* Every heading gets the same space above it, h2 or h3: the site's headings are all
   one size (.prose :is(h2, h3), main.scss), so a bigger gap above the h2s didn't read
   as hierarchy. It read as uneven spacing (Ryan, 2026-11-09), and it went. The h2/h3
   split stays for the outline a screen reader walks. */
.help__section {
  scroll-margin-top: var(--space-5);
}
/* The page opens on its first section. The hidden h1 sits before it, so the global
   :first-child reset never reaches this h2, and without this it would start lower
   than /about's first line does. */
.help__section:first-of-type {
  margin-top: 0;
}
/* A command to paste, on a line of its own. The prose chip (.prose code) wraps
   anywhere, which is right for an address in a sentence and wrong for a command: on a
   phone it split "--scope" after its dashes. One line that scrolls inside its own box
   instead, and tabindex on the element so a keyboard can scroll it too. */
.help__cmd {
  display: block;
  width: fit-content;
  margin-top: var(--space-1);
  white-space: pre;
  overflow-wrap: normal;
  overflow-x: auto;
}
</style>
