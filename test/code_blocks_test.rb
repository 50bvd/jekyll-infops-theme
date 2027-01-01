# frozen_string_literal: true

require_relative "helper"

class CodeBlocksTest < Minitest::Test
  include SiteHelper

  def page(body, config = {})
    site = build({ "_posts/2026-01-01-a.md" => post(body) }, config)
    output(site, "2026/01/01/a.html")
  end

  def text(html)
    CGI.unescapeHTML(html[%r{<code>(.*?)</code>}m, 1].gsub(/<[^>]+>/, ""))
  end

  def test_frame_with_language_numbers_and_copy_button
    html = page("```bash\ncd /opt\nls\n```")
    assert_includes html, '<span class="code-lang">bash</span>'
    assert_includes html, 'class="copy-btn"'
    assert_includes html, "<span>1</span><span>2</span></div>"
    assert_equal "cd /opt\nls\n", text(html)
  end

  def test_one_line_has_no_numbers
    refute_includes page("```bash\nls\n```"), "code-line-numbers"
  end

  # The last line break of this block is inside a <span>
  def test_json_lines_are_counted_once
    assert_equal 3, page("```json\n{\n  \"a\": 1\n}\n```").scan(%r{<span>\d+</span>}).size
  end

  def test_code_is_kept_whatever_it_contains
    code = "<script>alert(\"\\0 \\1 & CODE\")</script>\n"
    html = page("```html\n#{code}```")
    assert_equal code, text(html)
    refute_includes html, "<script>"
  end

  def test_no_language
    assert_includes page("```\nplain\n```"), '<span class="code-lang">code</span>'
  end

  def test_liquid_tag_and_plain_html_are_framed_too
    assert_includes page("{% highlight ruby %}\nputs 1\n{% endhighlight %}"), '<span class="code-lang">ruby</span>'
    html = page("<pre><code class=\"language-ruby\">puts 1 &lt; 2</code></pre>")
    assert_includes html, '<span class="nb">puts</span>'
    assert_equal "puts 1 < 2", text(html)
  end

  def test_each_block_is_framed_once
    assert_equal 2, page("```bash\nls\n```\n\n```yaml\na: 1\n```").scan("code-block-wrapper").size
  end

  def test_copy_button_can_be_removed
    refute_includes page("```bash\nls\n```", "theme_config" => { "code_copy_button" => false }), "copy-btn"
  end

  def test_feeds_keep_the_plain_code
    site = build({ "_posts/2026-01-01-a.md" => post("```bash\nls\n```"),
                   "feed.xml"               => "---\n---\n{{ site.posts.first.content }}" })
    refute_includes output(site, "feed.xml"), "copy-btn"
  end
end

class LexersTest < Minitest::Test
  def tokens(lang, code)
    Rouge::Lexer.find(lang).new.lex(code).to_a.map { |token, text| [token.shortname, text] }
  end

  def test_haproxy
    found = tokens("haproxy", "frontend web\n    bind 10.0.0.1:443 ssl   # TLS\n    acl api path_beg -i /api\n    timeout client 30s\n")
    assert_includes found, %w[kd frontend]
    assert_includes found, %w[nc web]
    assert_includes found, %w[k bind]
    assert_includes found, %w[m 10.0.0.1:443]
    assert_includes found, ["c1", "# TLS"]
    assert_includes found, %w[nt -i]
    assert_includes found, %w[m 30s]
  end

  def test_haproxy_keeps_every_character
    code = "global\n    log /dev/log local0\nbackend b\n  http-request deny if { path_reg \\.php$ } !ok\n  http-request set-header X \"a # b\" \\\n    if { src 10.0.0.0/8 }\n\n"
    assert_equal code, tokens("haproxy", code).map(&:last).join
    refute_includes tokens("haproxy", code).map(&:first), "err"
  end

  def test_shell_commands
    found = tokens("bash", "docker compose up -d && curl -sS https://docker.com/curl\n")
    assert_includes found, %w[nf docker]
    assert_includes found, %w[nt -d]
    assert_equal 1, found.count { |type, text| type == "nf" && text == "curl" }
  end
end
