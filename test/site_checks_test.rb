# frozen_string_literal: true

require_relative "helper"

class SiteChecksTest < Minitest::Test
  include SiteHelper

  def report(body, config = {}, **front)
    Dir.mktmpdir do |dir|
      ENV["INFOPS_CHECKS_REPORT"] = File.join(dir, "report.txt")
      build({ "_posts/2026-01-01-a.md" => post(body, **front), "about.html" => "---\n---\n<h2 id=\"me\">Me</h2>",
              "logo.svg" => "<svg/>" }, config)
      File.exist?(ENV["INFOPS_CHECKS_REPORT"]) ? File.readlines(ENV["INFOPS_CHECKS_REPORT"], chomp: true) : nil
    end
  ensure
    ENV.delete("INFOPS_CHECKS_REPORT")
  end

  def test_good_links
    assert_empty report(<<~MD)
      ## Here

      [page](/about.html) [section](/about.html#me) [here](#here) [full](https://example.org/about.html)
      [relative](../../../about.html) [query](/about.html?a=1) [other](https://nowhere.invalid/) [mail](mailto:a@b.c)
      ![logo](/logo.svg) <!-- <a href="/comment"> --> `<a href="/code">`
    MD
  end

  def test_broken_links
    {
      "[a](/none.html)"     => "broken link: /none.html",
      "[a](none.html)"      => "broken link: none.html",
      "![a](/none.png)"     => "broken link: /none.png",
      "[a](/about.html#no)" => "missing section: /about.html#no",
      "[a](#no)"            => "missing section: #no"
    }.each { |body, text| assert_equal ["_posts/2026-01-01-a.md: #{text}"], report(body) }
  end

  def test_link_that_forgets_the_baseurl
    config = { "baseurl" => "/blog" }
    assert_empty report("[a](/blog/about.html)", config)
    assert_equal 1, report("[a](/about.html)", config).size
  end

  def test_front_matter_and_alternative_text
    found = report("![](/logo.svg)", description: nil, tags: nil, image: "/none.png").join("\n")
    ["no description", "no tags", "image not found: /none.png", "1 image(s) without"].each { |text| assert_includes found, text }
  end

  def test_settings
    checks = ->(hash) { { "theme_config" => { "checks" => hash } } }
    assert_empty report("[a](/files/x)", checks.call("ignore" => ["/files/"]))
    assert_nil report("[a](/none)", checks.call("enabled" => false))
    assert_raises(Jekyll::Errors::FatalException) { report("[a](/none)", checks.call("strict" => true)) }
  end
end
