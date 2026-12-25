<script setup lang="ts">
// CONTACT_EMAIL is auto-imported from app/utils/site.
// Privacy + Terms live together on one page (two sections, #privacy / #terms).
// /privacy and /terms redirect here (routeRules). The "Last updated" line is
// stamped at commit time by scripts/stamp-legal-dates.mjs, when the page's words change.
// So the retention windows are written out here rather than read from
// shared/retention.ts, where a change would alter the policy without moving the date;
// tests/legalRetention.nuxt.test.ts fails while the two disagree.

usePageSeo({
  title: "Legal — Mahonia",
  description: "Mahonia’s privacy policy and terms of use, in plain language.",
});
</script>

<template>
  <div>
    <SiteTopbar label="Legal" />

    <main id="main-content" tabindex="-1" class="wrap page">
      <div class="prose">
        <h1 class="t-title">Legal</h1>
        <p class="t-muted">Last updated December 25, 2026</p>
        <p>
          How Mahonia handles your data, and the terms for using it. Jump to
          <a href="#privacy">Privacy</a> or <a href="#terms">Terms</a>.
        </p>

        <!-- ================= Privacy ================= -->
        <h2 id="privacy" class="legal__break">Privacy</h2>
        <p>
          Mahonia is made by one person. No advertising, and I don’t sell your data. Lists need no
          account; “My Gear” does, and the account holds your email and, if you set one, a display
          name. If
          anything here is unclear, email <a :href="`mailto:${CONTACT_EMAIL}`">{{ CONTACT_EMAIL }}</a>.
        </p>

        <h3>Where your data lives</h3>
        <p>
          Your list titles, folders, items, notes, weights, and trips are saved in your browser, and
          synced to the server once a list has an item with a name or a weight or holds a trip, or once
          you copy one of its links. Holding a trip means having a route or the trail’s distance, both
          of the trip’s dates, or a day filled in; a trail link on its own doesn’t count. A draft you
          never add anything to, and never copy a link from, is never sent anywhere.
        </p>
        <p>
          A synced list is private: unlisted, not indexed, and openable only by someone you give the
          link to. There’s no publish step.
        </p>
        <p>
          <strong>Body weight</strong> is optional, and only the Trip tab’s calorie estimates use
          it. It’s saved <strong>on this device only</strong>: it’s never sent to the server, so
          it can’t appear on a read-only link or in a JSON backup, and it doesn’t follow you to
          another device. Clear it (Your weight, in the editor’s ⋯ menu) and the estimates fall
          back to a stated assumption.
        </p>
        <p>
          Importing a map file, or drawing a route on the map, stores the line your
          <strong>route</strong> follows, and that’s the only geography Mahonia keeps. It travels with the list: anyone with the read-only link sees the
          map, the route line, and your waypoints, and the list’s JSON backup includes them. A
          recorded track often starts where you parked, which is sometimes where you live, so look
          at where the line begins before you share the link.
        </p>
        <p>
          <strong>Your location</strong> is asked for only when you press Show my location on a
          trip’s map, and your browser asks your permission first. It puts you on the map and says
          where you are on the route, and it stays <strong>on this device only</strong>: it’s never
          sent to the server or saved, so it can’t appear on a read-only link or in a JSON backup.
          Press the button again, or leave the map, and it’s gone.
        </p>
        <p>
          <strong>My Gear</strong>, your saved gear, is the one part that needs an account. It holds names,
          brands, and weights, plus any prices, product links, and calories. It belongs to you rather
          than to a browser, so signing in on another device brings it with you, and clearing this one
          doesn’t lose it. Gear goes into it only when you put it there: added in My Gear,
          saved from a list, imported from a file, or by an assistant you’ve connected.
        </p>
        <p>
          My Gear is private unless you turn on its <strong>read-only link</strong>. Anyone with that
          link sees your gear and kits, with their weights and specs, and your name only if you’ve set
          one. It never shows prices, and shows food only where it’s packed in a kit. Turning it off
          stops the link at once.
        </p>

        <h3>What Mahonia collects in the background</h3>
        <ul>
          <li>
            <strong>Request data.</strong> Your IP address and basic request details, processed
            briefly to serve pages, apply rate limits, and stop abuse. The host keeps standard
            short-lived logs.
          </li>
          <li>
            <strong>Analytics.</strong> Cookieless, aggregate counts of page views, a handful of in-app
            actions (making a list, importing one, copying a read-only link, opening Packing or Trip,
            signing in). No advertising cookies, no cross-site tracking, no profile.
          </li>
        </ul>
        <p>
          An account holds an email address, an optional display name, and the public half of any
          passkey you add. There are no passwords: you sign
          in with a passkey or with a link sent to that address. Connecting an assistant stores
          a one-way record of its access, which can’t be used to sign in. Mahonia never asks for your real
          name or payment details, and a display name is shown only if you set one. The two things
          it can ask about you never leave your device: your body weight (optionally, for trip
          planning), and where you are, when you press Show my location; see above.
        </p>

        <h3>What you type can improve the shared catalog</h3>
        <p>
          When you type a piece of gear that isn’t already in Mahonia’s catalog, the brand, name,
          and weight are noted. If the same item is typed on <strong>three or more different
          lists</strong>, it’s added to the public catalog with the median weight, so everyone
          gets a suggestion instead of typing it again. Only branded products qualify; generic
          words like “tent” or “snacks” never make it in.
        </p>
        <p>
          Nothing that identifies you goes with it: not your list, not your account, not your
          email. What travels is the product and the weight, and the result is a catalog entry
          indistinguishable from any other.
        </p>

        <h3>The services Mahonia relies on</h3>
        <p>
          Five US-based providers run the plumbing, so your data may be processed there:
          <strong>Vercel</strong> (hosting, delivery, analytics), <strong>Neon</strong> (the
          database), <strong>Upstash</strong> (rate limiting, and the short-lived challenge a
          passkey needs), <strong>Resend</strong> (sending sign-in links, so it handles
          your email address), and <strong>GitHub</strong>, where feedback you send from the app
          becomes a public issue carrying only what was in the box when you sent it.
        </p>
        <p>
          When a list has a route, the Trip tab draws it on a topographic map that your browser
          puts together from two free, open services: <strong>OpenFreeMap</strong>, which serves
          the map itself from OpenStreetMap data, and <strong>Mapterhorn</strong>, which serves the
          heights its contours and shading are drawn from. Asking for them tells those servers
          roughly which part of the map is on screen (with Show my location on, often the area
          you’re in) and that the request came from mahonia.app, never which list you’re looking
          at: your browser draws the route over the map, and never sends its line.
          They’re the only things your browser loads from anyone else.
        </p>
        <p>
          Importing a map file, and drawing or reshaping a route on the map, asks those same two
          services for more: the pieces of the map the route runs through, so its line can follow
          the trails drawn there, and the ground’s heights along any stretch that has none of its
          own. That tells them roughly where the route goes, to within a couple of kilometres,
          whether or not that part of the map is on screen. It still doesn’t send them the line
          itself, or say which list it belongs to.
        </p>
        <p>
          Mahonia’s server also fetches a linked trail site’s icon (about once a month per site), a list you import
          from LighterPack, a map file an assistant gives a list by its link, and a connecting assistant’s
          public description of itself. None of these requests carries anything about you.
        </p>
        <p>
          When you type into a trip day’s “Add something”, or into any field there that names a place
          (a trailhead, a stop, where you sleep or where you get on a ride), Mahonia’s server sends
          what you’ve typed to <strong>Photon</strong>, komoot’s search of OpenStreetMap, to suggest
          places by that name. On a list with a route it also sends roughly where that day ends, rounded to about a
          kilometer, so the inn in this valley comes before one in the next country. When the Trip
          tab’s map opens with no route and no places on it yet, the server sends Photon the
          trail’s name, or the list’s name, so the map can open where the trail is. Those words and
          that rough position are all Photon gets: nothing that says who you are, and the request
          comes from Mahonia’s server, not your browser. A place you pick keeps its position on the
          list, and anyone you share the list with can open it in Google Maps.
        </p>
        <p>
          On a list with a route and dates, each trip day says what its date is usually like
          where it ends, and once the day is over, what its weather was. For that, Mahonia’s
          server asks <strong>Open-Meteo</strong>’s archive of past weather about roughly where
          the day ends, rounded to about a kilometre, and its height: for what’s usual, with the
          month and day and never the year; for a day that’s over, with its date. It never sends
          the list or anything about you, and the request comes from Mahonia’s server, not your
          browser. The figures are worked out from Open-Meteo’s data (CC BY 4.0), which comes from
          the ECMWF’s ERA5 reanalysis and, for the last few days, weather models.
        </p>
        <p>
          For a trip day close enough to have a forecast, Mahonia’s server also asks for the
          forecast there: inside the United States, up to a week ahead, the
          <strong>National Weather Service</strong>, sent the same rounded position, for the
          forecast and any warnings in force there; elsewhere, up to
          nine days ahead, or whenever the Weather Service doesn’t answer,
          <strong>MET Norway</strong>, sent the rounded position and height. Neither is sent anything
          else, and the forecast is shown, never kept. Data from MET Norway (CC BY 4.0).
        </p>

        <h3>Keeping and deleting your data</h3>
        <p>Removing things is mostly in your hands:</p>
        <ul>
          <li>
            In a list’s ⋯ menu, “Forget this list” takes it off this browser (it stays online for
            anyone with the link), and “Delete this list” removes it from the server for everyone.
          </li>
          <li>
            In “My Gear”, “Remove” takes a piece of gear out and keeps it out. Signing out
            leaves your gear where it is, ready for the next time you sign in. “Sign out
            everywhere” signs out all your devices and disconnects your assistants.
          </li>
          <li>
            “Delete account” in your account removes your email, display name, passkeys,
            assistant connections, and saved gear, straight away and without asking me. It asks
            separately whether to delete your lists; by default they stay, because they belong to
            their edit links rather than to your account.
          </li>
          <li>
            For anything else, including a copy or deletion of a shared list, email
            <a :href="`mailto:${CONTACT_EMAIL}`">{{ CONTACT_EMAIL }}</a>.
          </li>
        </ul>
        <p>
          Some things are also cleaned up automatically. A list that hasn’t been edited for
          <strong>30 days</strong> is removed if it has one item or none and holds no trip: no route or
          trail distance, no day filled in, and not both of the trip’s dates. A list with two items or
          more, or that holds a trip, never expires. A list
          you delete, or one that’s cleaned up, is held for <strong>90 days</strong> before it’s
          deleted for good, so if you’ve lost one, email me and I’ll see what can be recovered.
        </p>
        <p>
          No system is perfectly secure. Please don’t put sensitive personal information into a
          list.
        </p>

        <h3>What Mahonia doesn’t do</h3>
        <ul>
          <li>No passwords, no advertising. Lists need no account at all.</li>
          <li>No selling your data and no cross-site tracking.</li>
          <li>
            No advertising cookies, tracking pixels, or third-party trackers. The map above is the
            only thing loaded from anyone else, and it’s terrain and place names, not a tracker.
          </li>
          <li>
            No tracking where you are. The map shows you only while Show my location is on, and only
            on your screen; your location is never recorded or sent anywhere.
          </li>
        </ul>

        <h3>Children</h3>
        <p>
          Mahonia isn’t directed at children under 13 and doesn’t knowingly collect data from them.
          If you believe a child has provided data through Mahonia, email me and I’ll remove it.
        </p>

        <h3>Changes to this policy</h3>
        <p>Material changes will be reflected here with an updated date.</p>

        <!-- ================= Terms ================= -->
        <h2 id="terms" class="legal__break">Terms of Use</h2>
        <p>
          By using Mahonia you agree to what’s below. If you don’t agree, don’t use it.
        </p>

        <h3>What Mahonia is</h3>
        <p>
          A free tool for making and sharing packing lists. A list’s private edit link is the key
          to changing it, along with any account it’s filed under; a separate read-only link lets
          others view it.
        </p>

        <h3>The edit link is your responsibility</h3>
        <p>
          Anyone who has a list’s edit link can change that list. Keep it private and save it
          somewhere safe. If you lose it and the list isn’t filed under your account, I can’t
          recover edit access for you.
        </p>

        <h3>Your content is yours</h3>
        <p>
          You keep ownership of the lists you create. Making or sharing one gives me permission to
          store it and show it to whoever has its links, so the feature works, and that permission
          ends when you remove the content. You’re responsible for what you put in your lists and
          for having the right to share it. A read-only link, to a list or to your gear, works for
          anyone who has it, and links get passed on, so don’t share anything you wouldn’t want seen.
        </p>

        <h3>Fair use of Mahonia</h3>
        <p>
          Please don’t use Mahonia to break the law, infringe others’ rights, post abusive or
          deceptive content, impersonate people, or attack, overload, or scrape the service.
          “Report list” in a shared list’s ⋯ menu opens the feedback box with the list’s title
          already in it, and like any feedback it becomes a public issue. To report something
          privately or request a takedown, email
          <a :href="`mailto:${CONTACT_EMAIL}`">{{ CONTACT_EMAIL }}</a> with enough detail to find
          the content. I may remove content or limit access.
        </p>

        <h3>It’s free and provided “as is”</h3>
        <p>
          Mahonia may change, pause, or shut down at any time, and isn’t guaranteed to keep your data
          forever. Keep your own backups of anything important: the editor can export your list,
          and your account can download everything filed under it.
          It’s provided <strong>as is</strong> and <strong>as available</strong>, with no warranties
          of any kind and no guarantee of availability, accuracy, or fitness for any particular
          purpose, to the fullest extent the law allows. Weights, the catalog, and totals may be
          wrong or out of date. Don’t rely on Mahonia for anything safety-critical, and verify your
          own kit before you head out.
        </p>

        <h3>Limitation of liability</h3>
        <p>
          To the fullest extent permitted by law, I’m not liable for any indirect, incidental, or
          consequential damages, or for any loss of data, arising from your use of (or inability to
          use) Mahonia.
        </p>

        <h3>Changes to these terms</h3>
        <p>
          These terms may change. Material changes will be reflected here with a new date, and
          continuing to use Mahonia after a change means you accept the updated terms.
        </p>

        <h3>Governing law</h3>
        <p>
          These terms are governed by the laws of the State of Oregon, United States, without regard
          to its conflict-of-laws rules. Nothing here limits any rights you have under the mandatory
          laws of the place you live.
        </p>

        <h3>Open source, and the code Mahonia borrows</h3>
        <p>
          Mahonia’s own code is open source under the MIT license. It also ships a handful of
          libraries other people wrote (the map, the framework it’s built on) and their
          licenses ask for credit where the code goes. That credit is at
          <a href="/licenses.txt">/licenses.txt</a>, along with the map data’s.
        </p>

        <!-- ================= Contact ================= -->
        <h2 class="legal__break">Questions?</h2>
        <p>
          Anything about your privacy or these terms:
          <a :href="`mailto:${CONTACT_EMAIL}`">{{ CONTACT_EMAIL }}</a>. See also
          <NuxtLink to="/about">About</NuxtLink>.
        </p>
      </div>
    </main>
  </div>
</template>

<style scoped>
/* The two major sections (Privacy / Terms) get a quiet top rule + extra air to
   mark the break — the site's headings are all one size, so the hierarchy comes
   from the rule and spacing, not a bigger font. */
.legal__break {
  margin-top: var(--space-7);
  padding-top: var(--space-5);
  border-top: 1px solid var(--border-strong);
  scroll-margin-top: var(--space-5);
}
/* Subsection headings are demoted from h2 so the section titles are the parent level;
   the site's single heading treatment covers both (.prose :is(h2, h3), main.scss),
   where this used to restate it verbatim. */
</style>
