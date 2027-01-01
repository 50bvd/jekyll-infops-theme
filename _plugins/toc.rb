# frozen_string_literal: true
#
# _plugins/toc.rb — table of contents of the posts (front matter `toc: true`),
# from their h2, h3 and h4. Exposes page.toc_html (layout: post), absent when the
# post has fewer headings than theme_config.toc_min_headings.
# assets/js/modules/toc.js only highlights the section being read.
require "cgi"
require "erb"

module InfopsToc
  HEADING = %r{<h([2-4])\b([^>]*)>(.*?)</h\1>}m
  ID      = /\sid="([^"]+)"/
  Entry   = Struct.new(:level, :id, :text, :children)

  module_function

  # Headings written without an id (HTML, includes) get one
  def add_ids(html)
    index = -1
    html.gsub(HEADING) do
      level, attributes, text = $1, $2, $3
      index += 1
      attributes += %( id="heading-#{index}") unless attributes.match?(ID)
      "<h#{level}#{attributes}>#{text}</h#{level}>"
    end
  end

  def entries(html)
    html.scan(HEADING).map do |level, attributes, text|
      Entry.new(level.to_i, CGI.unescapeHTML(attributes[ID, 1]), text.gsub(/<[^>]+>/, "").strip, [])
    end
  end

  # A heading goes under the closest one above it with a lower level
  def tree(entries)
    root  = Entry.new(1, nil, nil, [])
    stack = [root]
    entries.each do |entry|
      stack.pop while stack.last.level >= entry.level
      stack.last.children << entry
      stack << entry
    end
    root.children
  end

  def list(entries)
    items = entries.map do |entry|
      link = %(<a href="##{ERB::Util.url_encode(entry.id)}">#{entry.text}</a>)
      "<li>#{link}#{list(entry.children) unless entry.children.empty?}</li>"
    end
    "<ul>#{items.join}</ul>"
  end
end

Jekyll::Hooks.register :documents, :post_convert do |post|
  theme = post.site.config["theme_config"] || {}
  next if !post.data["toc"] || theme["show_toc"] == false

  post.content = InfopsToc.add_ids(post.content)
  headings = InfopsToc.entries(post.content)
  next if headings.empty? || headings.size < (theme["toc_min_headings"] || 1).to_i

  post.data["toc_html"] = InfopsToc.list(InfopsToc.tree(headings))
end
