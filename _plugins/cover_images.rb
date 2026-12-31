# frozen_string_literal: true
#
# _plugins/cover_images.rb — article cover images
#
# For every post:
#   · custom cover — front matter `image:` (+ optional `image_light:` for the
#     light theme) pointing to a file that exists → used as is;
#   · otherwise a cover is generated at build time from the title, the tags,
#     the site name and the date, in a dark and a light variant (SVG,
#     1200×630). When `rsvg-convert` is available (it is in the Docker image),
#     a PNG copy is also produced and used for Open Graph / Twitter cards,
#     since social networks don't accept SVG. Custom SVG covers get one too.
#
# Pages without a cover share theme_config.seo.image; when that file does not
# exist, an image is generated from the site title and tagline.
#
# Two styles, theme_config.covers.style:
#   · title   (default) the full title, the tags and the date;
#   · keyword one big word, a subtitle and a colour per subject. The word is the
#     first tag and the subtitle the next three; a post can choose its own:
#     cover_title: "PI-HOLE 6", cover_subtitle: "DNS · Smart TV", cover_color: "#e94560"
#
# Exposes page.cover, page.cover_light and page.cover_generated to templates
# (see _includes/cover.html). Config: theme_config.covers (see _config.yml).
require "base64"
require "cgi"
require "fileutils"
require "open3"

module InfopsCovers
  W = 1200
  H = 630
  OUT_DIR = "assets/images/covers"

  PALETTES = {
    "dark" => {
      bg: "#0d1117", grid: "rgba(88,166,255,0.07)", orb1: "#58a6ff", orb2: "#a5a5ff",
      title: "#e6edf3", muted: "#8b949e", accent: "#58a6ff", tag_bg: "rgba(88,166,255,0.12)",
      tag_border: "rgba(88,166,255,0.35)", g1: "#58a6ff", g2: "#a5a5ff", g3: "#56d364"
    },
    "light" => {
      bg: "#eef2f8", grid: "rgba(37,99,235,0.08)", orb1: "#2563eb", orb2: "#7c3aed",
      title: "#111827", muted: "#4b5563", accent: "#2563eb", tag_bg: "rgba(37,99,235,0.08)",
      tag_border: "rgba(37,99,235,0.3)", g1: "#2563eb", g2: "#7c3aed", g3: "#0891b2"
    }
  }.freeze

  # "keyword" style: colours, and the words written in capitals in the subtitle
  COLORS = %w[#3b82f6 #ef4444 #10b981 #f39237 #a855f7 #0ea5e9 #eab308 #e94560 #2dd4bf].freeze
  ACRONYMS = %w[ad api aws cli cpu css dkim dmarc dns gpu html http https imap ios ip ips isms jwt k8s kms
                kvm ldap lxc mqtt nas nfs pbs pdf php raid rhel seo sftp sql spf ssd ssh ssl sso sssd tcp tls
                tv udp vm vpn waf xml yaml zfs].freeze
  # JetBrains Mono (basic Latin), embedded: an SVG shown by <img> cannot load a font
  FONT = File.join(__dir__, "cover_font.woff2")

  module_function

  def esc(str)
    CGI.escapeHTML(str.to_s)
  end

  def source_file?(site, path)
    return false if path.nil? || path.to_s.strip.empty? || path.to_s =~ %r{\A[a-z]+://}i
    File.file?(File.join(site.source, path.to_s.sub(%r{\A/}, "")))
  end

  # Greedy word wrap on an estimated glyph width
  def wrap(text, font_size, max_width, max_lines)
    max_chars = [(max_width / (font_size * 0.62)).floor, 8].max   # bold sans ≈ 0.6 em per glyph
    lines = [""]
    text.split(/\s+/).each do |word|
      candidate = lines.last.empty? ? word : "#{lines.last} #{word}"
      if candidate.length <= max_chars
        lines[-1] = candidate
      else
        lines << word
      end
    end
    if lines.length > max_lines
      lines = lines.first(max_lines)
      lines[-1] = lines[-1].sub(/\s*\S*\z/, "") + " …"
    end
    lines
  end

  def svg(site, post, theme)
    c     = PALETTES[theme]
    title = post.data["title"].to_s
    tags  = Array(post.data["tags"]).first(5).map { |t| "##{t}" }
    date  = post.date ? post.date.strftime("%b %d, %Y") : ""
    host  = site.config["url"].to_s.sub(%r{\Ahttps?://}, "").sub(%r{/\z}, "")
    host  = site.config["title"].to_s if host.empty?
    brand = site.config["title"].to_s

    size  = if title.length <= 38 then 68 elsif title.length <= 70 then 58 else 50 end
    lines = wrap(title, size, 1040, 4)
    lh    = (size * 1.18).round
    top   = 210 + [(4 - lines.length), 0].max * (lh / 2)
    title_svg = lines.each_with_index.map do |l, i|
      %(<text x="80" y="#{top + i * lh}" font-size="#{size}" font-weight="800" fill="#{c[:title]}" font-family="Inter, 'Segoe UI', 'DejaVu Sans', Arial, sans-serif" letter-spacing="-1">#{esc(l)}</text>)
    end.join("\n  ")

    x = 80
    tags_svg = tags.map do |t|
      w = (t.length * 13.2 + 34).round
      break_out = x + w > W - 80
      next "" if break_out
      s = %(<rect x="#{x}" y="520" width="#{w}" height="44" rx="22" fill="#{c[:tag_bg]}" stroke="#{c[:tag_border]}"/>) +
          %(<text x="#{x + w / 2}" y="549" font-size="22" text-anchor="middle" fill="#{c[:accent]}" font-family="'JetBrains Mono', 'DejaVu Sans Mono', monospace">#{esc(t)}</text>)
      x += w + 14
      s
    end.join("\n  ")

    <<~SVG
      <svg xmlns="http://www.w3.org/2000/svg" width="#{W}" height="#{H}" viewBox="0 0 #{W} #{H}" role="img" aria-label="#{esc(title)}">
        <defs>
          <linearGradient id="bar" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stop-color="#{c[:g1]}"/><stop offset="0.5" stop-color="#{c[:g2]}"/><stop offset="1" stop-color="#{c[:g3]}"/>
          </linearGradient>
          <radialGradient id="o1" cx="0.12" cy="0.1" r="0.55">
            <stop offset="0" stop-color="#{c[:orb1]}" stop-opacity="0.28"/><stop offset="1" stop-color="#{c[:orb1]}" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="o2" cx="0.92" cy="0.95" r="0.55">
            <stop offset="0" stop-color="#{c[:orb2]}" stop-opacity="0.22"/><stop offset="1" stop-color="#{c[:orb2]}" stop-opacity="0"/>
          </radialGradient>
          <pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse">
            <path d="M48 0H0V48" fill="none" stroke="#{c[:grid]}" stroke-width="1"/>
          </pattern>
        </defs>
        <rect width="#{W}" height="#{H}" fill="#{c[:bg]}"/>
        <rect width="#{W}" height="#{H}" fill="url(#grid)"/>
        <rect width="#{W}" height="#{H}" fill="url(#o1)"/>
        <rect width="#{W}" height="#{H}" fill="url(#o2)"/>
        <rect width="#{W}" height="8" fill="url(#bar)"/>
        <circle cx="92" cy="92" r="9" fill="#ff5f56"/><circle cx="122" cy="92" r="9" fill="#ffbd2e"/><circle cx="152" cy="92" r="9" fill="#27ca3f"/>
        <text x="184" y="100" font-size="24" fill="#{c[:accent]}" font-family="'JetBrains Mono', 'DejaVu Sans Mono', monospace">~/#{esc(brand)} $</text>
        #{title_svg}
        #{tags_svg}
        <text x="#{W - 80}" y="100" font-size="22" text-anchor="end" fill="#{c[:muted]}" font-family="'JetBrains Mono', 'DejaVu Sans Mono', monospace">#{esc(date)}</text>
        <text x="#{W - 80}" y="#{H - 40}" font-size="22" text-anchor="end" fill="#{c[:muted]}" font-family="'JetBrains Mono', 'DejaVu Sans Mono', monospace">#{esc(host)}</text>
      </svg>
    SVG
  end

  def hex(color, factor = 1.0, base = [0, 0, 0])
    rgb = color.delete("#").scan(/../).map { |h| h.to_i(16) }
    "rgb(#{rgb.zip(base).map { |v, b| (b + v * factor).round.clamp(0, 255) }.join(',')})"
  end

  def label(tag)
    tag.to_s.split(/[-_\s]+/).map { |w| ACRONYMS.include?(w.downcase) ? w.upcase : w[0].to_s.upcase + w[1..].to_s }.join(" ")
  end

  def font_face
    @font_face ||= if File.file?(FONT)
                     data = Base64.strict_encode64(File.binread(FONT))
                     "<style>@font-face{font-family:'Cover Mono';font-weight:400 800;src:url(data:font/woff2;base64,#{data})}</style>"
                   else
                     ""
                   end
  end

  def keyword_svg(site, post, theme)
    tags    = Array(post.data["tags"]).map(&:to_s)
    word    = (post.data["cover_title"] || tags.first&.tr("-_", "  ") || post.data["title"]).to_s.upcase
    parts   = tags.drop(post.data["cover_title"] ? 0 : 1).reject { |t| label(t).casecmp?(word) }.first(3).map { |t| label(t) }
    parts.pop while parts.length > 1 && parts.join(" · ").length > 35
    sub     = (post.data["cover_subtitle"] || parts.join(" · ")).to_s
    color   = post.data["cover_color"].to_s
    color   = COLORS[word.sum % COLORS.length] unless color.match?(/\A#\h{6}\z/)
    host    = site.config["url"].to_s.sub(%r{\Ahttps?://}, "").sub(%r{/\z}, "")
    host    = site.config["title"].to_s if host.empty?

    light   = theme == "light"
    accent  = light ? hex(color, 0.72) : color
    bg      = light ? ["#f8fafc", "#e2e8f0"] : ["rgb(9,13,23)", hex(color, 0.13, [9, 9, 9])]
    # monospace: 0.6 em per character; the text stops before the circles (x = 850)
    fit     = ->(text, max) { [max, (770 / (0.6 * [text.length, 1].max)).floor].min }
    dots    = (0..7).flat_map { |i| (0..5).map { |j| %(<circle cx="#{890 + 35 * i}" cy="#{410 + 35 * j}" r="2.5"/>) } }.join
    font    = "'Cover Mono', 'JetBrains Mono', 'DejaVu Sans Mono', monospace"

    <<~SVG
      <svg xmlns="http://www.w3.org/2000/svg" width="#{W}" height="#{H}" viewBox="0 0 #{W} #{H}" role="img" aria-label="#{esc(post.data["title"])}">
        <defs>
          #{font_face}
          <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#{bg[0]}"/><stop offset="1" stop-color="#{bg[1]}"/>
          </linearGradient>
        </defs>
        <rect width="#{W}" height="#{H}" fill="url(#bg)"/>
        <rect width="8" height="#{H}" fill="#{accent}"/>
        <g fill="none" stroke="#{accent}" stroke-width="2.5"><circle cx="1020" cy="210" r="150"/><circle cx="1020" cy="210" r="95"/></g>
        <g fill="#{accent}" fill-opacity="0.3">#{dots}</g>
        <g font-family="#{font}">
          <text x="80" y="290" font-size="#{fit.call(word, 88)}" font-weight="800" fill="#{accent}">#{esc(word)}</text>
          <text x="82" y="355" font-size="#{fit.call(sub, 36)}" fill="#{light ? '#1f2937' : '#e6edf3'}">#{esc(sub)}</text>
          <text x="82" y="405" font-size="24" fill="#{light ? '#5b6472' : '#8b949e'}">#{esc(host)}</text>
        </g>
      </svg>
    SVG
  end

  def rsvg?
    return @rsvg unless @rsvg.nil?
    @rsvg = system("command -v rsvg-convert >/dev/null 2>&1")
  end

  # What svg / keyword_svg need from a post, for the image of the site itself
  Card = Struct.new(:data, :date)

  def draw(site, cfg, post, theme)
    cfg["style"] == "keyword" ? keyword_svg(site, post, theme) : svg(site, post, theme)
  end

  class Generator < Jekyll::Generator
    priority :low

    def generate(site)
      cfg = site.config.dig("theme_config", "covers") || {}
      png = cfg["enabled"] != false && cfg["png"] != false && InfopsCovers.rsvg?
      site.config["infops_generated_covers"] = [] # [SVG, PNG] paths in the built site
      default_image(site, cfg, png)
      return if cfg["enabled"] == false

      site.posts.docs.each do |post|
        custom = post.data["image"]
        custom = custom["path"] if custom.is_a?(Hash)
        if InfopsCovers.source_file?(site, custom)
          post.data["cover"] = custom
          light = post.data["image_light"]
          post.data["cover_light"] = light if InfopsCovers.source_file?(site, light)
          if png && File.extname(custom.to_s).casecmp?(".svg")
            shared = "/#{OUT_DIR}/#{post.basename_without_ext}.png"
            site.config["infops_generated_covers"] << [custom, shared]
            post.data["image"] = post.data["image"].is_a?(Hash) ? post.data["image"].merge("path" => shared) : shared
          end
          next
        end

        name = post.basename_without_ext
        %w[dark light].each do |theme|
          add_svg(site, "#{name}-#{theme}.svg", InfopsCovers.draw(site, cfg, post, theme))
        end
        post.data["cover"]           = "/#{OUT_DIR}/#{name}-dark.svg"
        post.data["cover_light"]     = "/#{OUT_DIR}/#{name}-light.svg"
        post.data["cover_generated"] = true

        # Open Graph needs a raster image: PNG rendered after the site is written
        if png
          post.data["image"] = "/#{OUT_DIR}/#{name}.png"
          site.config["infops_generated_covers"] << [post.data["cover"], post.data["image"]]
        else
          post.data.delete("image") # the configured file is missing: don't advertise it
        end
      end
    end

    private

    def add_svg(site, name, content)
      page = Jekyll::PageWithoutAFile.new(site, site.source, OUT_DIR, name)
      page.content = content
      page.data["layout"] = nil
      page.data["sitemap"] = false
      site.pages << page
    end

    # Image shared by the pages without a cover (home, archives, about…)
    def default_image(site, cfg, png)
      seo = (site.config["theme_config"] ||= {})["seo"] ||= {}
      return if seo["image"].to_s =~ %r{\A[a-z]+://}i || InfopsCovers.source_file?(site, seo["image"])
      return seo["image"] = "" unless png # nothing to show: don't advertise a missing file

      words = site.config["tagline"].to_s.split(/\s*[·|,]\s*/).reject(&:empty?)
      card  = Card.new({ "title" => site.config["title"].to_s, "tags" => words, "cover_title" => site.config["title"].to_s,
                         "cover_subtitle" => words.first(3).join(" · "), "cover_color" => COLORS.first }, nil)
      add_svg(site, "site.svg", InfopsCovers.draw(site, cfg, card, "dark"))
      seo["image"] = "/#{OUT_DIR}/site.png"
      site.config["infops_generated_covers"] << ["/#{OUT_DIR}/site.svg", seo["image"]]
    end
  end
end

Jekyll::Hooks.register :site, :post_write do |site|
  (site.config["infops_generated_covers"] || []).each do |from, to|
    svg = File.join(site.dest, from)
    png = File.join(site.dest, to)
    next unless File.file?(svg)

    FileUtils.mkdir_p(File.dirname(png))
    _out, err, status = Open3.capture3("rsvg-convert", "-w", InfopsCovers::W.to_s, "-h", InfopsCovers::H.to_s, "-o", png, svg)
    Jekyll.logger.warn("cover_images:", "PNG failed for #{from}: #{err.strip}") unless status.success?
  end
end
