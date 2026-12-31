---
layout: post
title: "A GoatCounter visitor counter on a Jekyll site: built in, then refreshed"
date: 2026-07-07
author: "50bvd"
categories: [Infrastructure, Analytics]
tags: [jekyll, goatcounter, ruby, analytics, haproxy, csp, pihole]
description: "Showing the monthly visitors of a whole Jekyll site: the right GoatCounter endpoint, a number written at build time and refreshed in the browser, and the CSP header and DNS blocklist that kept it at zero."
image: /assets/images/posts/goatcounter-dark.svg
image_light: /assets/images/posts/goatcounter-light.svg
---

GoatCounter is a lightweight, privacy-friendly alternative to Google Analytics. Showing a simple "visitors / month" number on the home page looks trivial. It took me two attempts: the first version of this article used an endpoint that only counted one page, and two pieces of my own network were hiding the rest.

{% include callout.html type="info" title="Updated in December 2026" content="The July version called `/counter//.json`, which only counts visits to the home page, and said the browser could not read it. Both points are corrected below." %}

## The right endpoint

**The statistics API** (`/api/v0/stats/total`) always requires a token, even when the dashboard is public:

{% capture term11 %}
$ curl -s https://MYCODE.goatcounter.com/api/v0/stats/total
{"error":"no Authorization header"}
{% endcapture %}
{% include terminal.html content=term11 title="Statistics API without a token" prompt="user@laptop:~" %}

**The public visitor counter** needs no token. Its address contains the path of the page to count, so `/counter//.json` means "the page `/`", in other words the home page alone. For the whole site, the path is the word `TOTAL`:

```bash
curl -s "https://MYCODE.goatcounter.com/counter/TOTAL.json?start=month"
```

Three things to know:

- it answers `403` until **Settings → Allow adding visitor counts on your website** is ticked;
- the number is cached, for up to 4 hours;
- `count` is formatted text (`"1,234"`), not a number: strip everything that is not a digit.

## Step 1: write the number at build time

A Jekyll plugin asks for the count during `jekyll build` and puts it straight into the HTML. The number is there as soon as the page arrives, even without JavaScript.

```ruby
# _plugins/goatcounter_stats.rb
require "net/http"
require "json"

Jekyll::Hooks.register :site, :after_reset do |site|
  code = site.config.dig("analytics", "goatcounter_code").to_s
  next if ENV["JEKYLL_ENV"] != "production" || code !~ /\A[a-z0-9-]+\z/i

  begin
    uri = URI("https://#{code}.goatcounter.com/counter/TOTAL.json?start=month")
    res = Net::HTTP.start(uri.host, uri.port, use_ssl: true, open_timeout: 5, read_timeout: 5) do |http|
      http.get(uri.request_uri)
    end
    if res.is_a?(Net::HTTPSuccess)
      count = JSON.parse(res.body)["count"].to_s.gsub(/\D/, "")
      site.config["goatcounter_visitors"] = count.to_i unless count.empty?
    else
      Jekyll.logger.warn "GoatCounter:", "HTTP #{res.code}"
    end
  rescue StandardError => e
    Jekyll.logger.warn "GoatCounter:", "count not fetched (#{e.message})"
  end
end
```

{% include callout.html type="warning" title="Building in an Alpine container" content="HTTPS requests need the `ca-certificates` package. If it is missing, the request fails, the build carries on and the number stays empty." %}

## Step 2: refresh it in the browser

A number written at build time ages until the next deployment. The public counter allows requests from other sites (`Access-Control-Allow-Origin: *`), so a few lines are enough to update it:

```javascript
var el = document.getElementById('stat-visitors');
fetch('https://MYCODE.goatcounter.com/counter/TOTAL.json?start=month')
  .then(function(r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
  .then(function(d) {
    var digits = String(d.count).replace(/\D/g, '');
    if (digits) el.textContent = digits;
  })
  .catch(function() { /* blocked or offline: keep the number from the build */ });
```

If the request fails, the number from the build stays in place. The site's security policy must allow it, with `https://MYCODE.goatcounter.com` in `connect-src`.

## Why it still showed nothing

The code was right, and the counter stayed empty. The cause was in front of the site, twice.

### The reverse proxy replaced the security policy

Apache was sending the correct `Content-Security-Policy` header. HAProxy, in front of it, overwrote it with a generic one, stricter, that did not know GoatCounter. Comparing the two answers shows it at once:

```bash
# straight from the container, then through the public address
curl -sI http://localhost:4000/ | grep -i content-security-policy
curl -sI https://mydomain.com/  | grep -i content-security-policy
```

`set-header` always replaces. The rule now adds a policy only when the application did not send its own:

```haproxy
http-after-response set-header Content-Security-Policy "default-src 'self'" if host_main { res.hdr(Content-Type) -m beg text/html } !{ res.hdr(Content-Security-Policy) -m found }
```

That one line was also blocking the comments and WebAssembly.

### Pi-hole blocked the domain

GoatCounter is on common blocklists, since it is an audience tool. On my network, its address resolved to `0.0.0.0`, both for my browser and for the server building the site:

```bash
getent hosts MYCODE.goatcounter.com     # 0.0.0.0 = blocked
docker exec -it pihole pihole allow MYCODE.goatcounter.com
```

Visitors who use a blocker are still not counted, and that is their choice: the figure is a trend, not an exact audience.

## Checking

```bash
# the number is in the page itself
curl -s https://mydomain.com/ | grep -A3 'id="stat-visitors"'

# the endpoint answers from the server that builds the site
curl -s -o /dev/null -w '%{http_code}\n' "https://MYCODE.goatcounter.com/counter/TOTAL.json?start=month"
```

`200` is good, `403` means the setting is off, and `000` means the network blocks it.

## Result

- The number covers the whole site, over the last month.
- It is in the HTML from the start, then refreshed when the browser is allowed to.
- When a header looks wrong, compare what the application sends with what the visitor receives before touching the code.
