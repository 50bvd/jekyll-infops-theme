# frozen_string_literal: true

require_relative "helper"

class TocTest < Minitest::Test
  include SiteHelper

  def toc(body, config = {}, **front)
    site = build({ "_posts/2026-01-01-a.md" => post(body, toc: true, **front) }, config)
    output(site, "2026/01/01/a.html")[%r{<nav>(.*?)</nav>}m, 1]
  end

  def test_nested_list
    assert_equal '<ul><li><a href="#one">One</a><ul><li><a href="#two">Two</a></li></ul></li>' \
                 '<li><a href="#three">Three</a></li></ul>', toc("## One\n\n### Two\n\n## Three")
  end

  def test_skipped_level_and_first_heading_lower_than_the_next
    assert_equal '<ul><li><a href="#a">A</a><ul><li><a href="#b">B</a></li></ul></li></ul>', toc("## A\n\n#### B")
    assert_equal '<ul><li><a href="#a">A</a></li><li><a href="#b">B</a></li></ul>', toc("### A\n\n## B")
  end

  def test_markup_is_removed_and_characters_stay_escaped
    assert_includes toc("## The `a<b>` & *co*"), ">The a&lt;b&gt; &amp; co</a>"
  end

  def test_accents_in_links
    assert_includes toc("## Été"), 'href="#%C3%A9t%C3%A9"'
  end

  def test_heading_without_id
    site = build({ "_posts/2026-01-01-a.md" => post("<h2>Raw</h2>", toc: true) })
    html = output(site, "2026/01/01/a.html")
    assert_includes html, '<h2 id="heading-0">Raw</h2>'
    assert_includes html, '<a href="#heading-0">Raw</a>'
  end

  def test_code_is_not_a_heading
    assert_equal "", toc("```html\n<h2>No</h2>\n```")
  end

  def test_minimum_and_switches
    config = { "theme_config" => { "toc_min_headings" => 2 } }
    assert_equal "", toc("## One", config)
    refute_equal "", toc("## One\n\n## Two", config)
    assert_equal "", toc("## One", { "theme_config" => { "show_toc" => false } })
    assert_equal "", toc("## One", toc: false)
  end
end
