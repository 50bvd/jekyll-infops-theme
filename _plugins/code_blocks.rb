# frozen_string_literal: true
#
# _plugins/code_blocks.rb — the frame of the code blocks: language, copy button,
# line numbers. Rouge has already coloured the code; everything is in the page
# when it arrives, and assets/js/modules/code-blocks.js only copies the text.
#
# Applied to the finished pages, not to the content of the posts: the RSS feed and
# the search index keep the plain code.
# Config: theme_config.code_copy_button (default: true).
require "cgi"
require "rouge"

module InfopsCode
  # ```lang, {% highlight lang %} and _includes/code-block.html (or plain HTML)
  CODE   = %r{<pre(?: class="highlight")?><code(?: class="language-(?<name>[^" ]+)"[^>]*)?>(?<code>.*?)</code></pre>}m
  FENCED = %r{<div class="(?<classes>[^"]*\bhighlighter-rouge)"><div class="highlight">#{CODE}</div>\s*</div>}m
  TAG    = %r{<figure class="highlight">#{CODE}</figure>}m
  PLAIN  = %w[plaintext text none].freeze

  module_function

  def frame_all(html, copy: true)
    html.gsub(FENCED) { frame($~, $~[:classes][/language-(\S+)/, 1], copy) }
        .gsub(TAG)    { frame($~, $~[:name], copy) }
        .gsub(CODE)   { $~[0].include?("tabindex") ? $~[0] : frame($~, $~[:name], copy, colour: true) }
  end

  def frame(match, lang, copy, colour: false)
    code = match[:code]
    return match[0] if code.strip.empty?

    code  = highlight(code, lang) if colour
    lang  = nil if PLAIN.include?(lang)
    lines = code.gsub(/<[^>]+>/, "").chomp.count("\n") + 1   # the last line break may be inside a tag
    <<~HTML.delete("\n").sub("CODE") { code }
      <div class="code-block-wrapper#{" has-line-numbers" if lines > 1}#{" language-#{CGI.escapeHTML(lang)}" if lang}">
      <div class="code-block-header"><span class="code-lang">#{CGI.escapeHTML(lang || "code")}</span>
      #{%(<button class="copy-btn" type="button" aria-label="Copy code">copy</button>) if copy}</div>
      <div class="code-block-body">#{numbers(lines) if lines > 1}
      <pre class="highlight" tabindex="0"><code>CODE</code></pre></div></div>
    HTML
  end

  def numbers(count)
    %(<div class="code-line-numbers" aria-hidden="true">#{(1..count).map { |n| "<span>#{n}</span>" }.join}</div>)
  end

  # Code written as HTML has not been through Rouge; code that holds tags is kept as is
  def highlight(code, lang)
    lexer = lang && Rouge::Lexer.find(lang)
    return code if lexer.nil? || code.include?("<")

    Rouge::Formatters::HTML.new.format(lexer.new.lex(CGI.unescapeHTML(code)))
  end
end

%i[documents pages].each do |owner|
  Jekyll::Hooks.register owner, :post_render do |page|
    next unless page.output_ext == ".html" && page.output&.include?("<pre")

    copy = page.site.config.dig("theme_config", "code_copy_button") != false
    page.output = InfopsCode.frame_all(page.output, copy: copy)
  end
end
