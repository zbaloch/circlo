package com.circlo.server.search;

import com.circlo.server.social.People;
import java.time.Instant;
import java.util.UUID;

/**
 * One thing a search found, as a row: nothing in it says who else may see it.
 *
 * @param type post, reply, person, circle, chat, message, shelf, contact, list, todo, source or article
 * @param id what it is (a circle's number, otherwise an id)
 * @param title its name or title; null for a post, reply or message, whose writer is {@code person}
 * @param text the part of its words around the match, at most {@link SearchQuery#EXCERPT} characters
 * @param person who wrote it, or who it is
 * @param image a signed link to its picture, when that isn't {@code person}'s photo
 * @param detail a quiet second line: a chat's, list's or feed's name, or who made a Shelf item
 * @param parentId what it's opened in: a reply's post, a message's chat, a to-do's list, an article's feed
 * @param seq a message's place in its chat
 * @param kind a Shelf item's kind
 * @param done a to-do that's ticked
 */
public record Hit(String type, String id, String title, String text, People.Person person, String image, String detail, Instant at,
        UUID parentId, Long seq, String kind, Boolean done) {

    Hit with(People.Person p) {
        return new Hit(type, id, title, text, p, image, detail, at, parentId, seq, kind, done);
    }
}
